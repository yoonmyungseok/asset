import type { Card, Prisma } from "@/generated/prisma/client";
import Decimal from "decimal.js";

import { prisma } from "@/lib/db";
import { toDecimal } from "@/lib/decimal";
import { ServiceError } from "@/lib/service-error";
import {
  applyLedgerBalanceEffects,
  getInternalTransferCategory,
  getReimbursementInCategory,
  getReimbursementOutCategory,
  isBankTransferMethod,
  reverseLedgerBalanceEffects,
  validateAccountForTransfer,
  type LedgerTxWithRelations,
} from "@/lib/services/bank-transfers";
import {
  resolveAccountIdForCard,
  validateCardForExpense,
  validateCheckingAccount,
} from "@/lib/services/card-payments";
import { getOrCreateTag } from "@/lib/services/core";
import { LEDGER_TX_INCLUDE } from "@/lib/api/serializers";
import type { z } from "zod";
import type {
  ledgerTransactionCreateSchema,
  ledgerTransactionUpdateSchema,
} from "@/lib/validations/ledger";

type LedgerCreate = z.infer<typeof ledgerTransactionCreateSchema>;
type LedgerUpdate = z.infer<typeof ledgerTransactionUpdateSchema>;
type TxClient = Prisma.TransactionClient;

type ResolvedCreatePayload = {
  type: string;
  category_id: number;
  account_id: number | null;
  to_account_id: number | null;
  card_id: number | null;
  linked_transaction_id: number | null;
  exclude_from_stats: boolean;
};

/**
 * 반환 입금(`reimbursement_in`)의 원거래 연결(`linked_transaction_id`) 유효성을 검증한다.
 * - 자기 참조·미존재 원거래(404)·허용 불가 유형(expense/reimbursement_out 외 400)·누적 초과 정산(400)을 차단한다.
 */
async function validateLinkedTransactionForSettlement(
  tx: TxClient,
  linkedTransactionId: number | null | undefined,
  settlementAmountValue: Decimal.Value,
  selfTransactionId?: number,
): Promise<number | null> {
  if (linkedTransactionId == null) {
    return null;
  }
  if (selfTransactionId != null && linkedTransactionId === selfTransactionId) {
    throw new ServiceError(400, "자기 자신을 원거래로 연결할 수 없습니다.");
  }
  const settlementAmount = toDecimal(settlementAmountValue);
  if (!settlementAmount.isFinite() || settlementAmount.lte(0)) {
    throw new ServiceError(400, "정산 금액은 0보다 커야 합니다.");
  }

  const parent = await tx.ledgerTransaction.findUnique({
    where: { id: linkedTransactionId },
    select: { id: true, type: true, amount: true, exclude_from_stats: true },
  });
  if (!parent) {
    throw new ServiceError(404, "연결할 원거래를 찾을 수 없습니다.");
  }
  if (parent.type !== "expense" && parent.type !== "reimbursement_out") {
    throw new ServiceError(400, "정산 입금은 지출 또는 반환예정 거래에만 연결할 수 있습니다.");
  }
  if (parent.type === "expense" && parent.exclude_from_stats) {
    throw new ServiceError(400, "지출 제외 거래에는 정산 입금을 연결할 수 없습니다.");
  }

  const agg = await tx.ledgerTransaction.aggregate({
    where: {
      linked_transaction_id: parent.id,
      type: "reimbursement_in",
      ...(selfTransactionId != null ? { id: { not: selfTransactionId } } : {}),
    },
    _sum: { amount: true },
  });
  const existingSettled = toDecimal(agg._sum.amount);
  const parentAmount = toDecimal(parent.amount);

  if (existingSettled.plus(settlementAmount).gt(parentAmount)) {
    const remaining = Decimal.max(0, parentAmount.minus(existingSettled));
    throw new ServiceError(
      400,
      `연결된 정산 합계가 원거래 금액을 초과할 수 없습니다. (현재 정산 ${existingSettled.toFixed()}원, 잔여 가능 ${remaining.toFixed()}원)`,
    );
  }

  return parent.id;
}

async function validateCardPaymentMethod(
  tx: TxClient,
  paymentMethodId: number | null | undefined,
  cardId: number | null | undefined,
): Promise<Card | null> {
  if (!cardId) {
    return null;
  }
  const card = await validateCardForExpense(tx, cardId);
  if (paymentMethodId) {
    const method = await tx.paymentMethod.findUnique({ where: { id: paymentMethodId } });
    if (method?.name === "카드") {
      return card;
    }
  }
  return card;
}

async function resolveCardBillPayment(tx: TxClient, payload: LedgerCreate): Promise<ResolvedCreatePayload> {
  if (!payload.card_id) {
    throw new ServiceError(400, "납부할 신용카드를 선택해 주세요.");
  }
  const card = await validateCardForExpense(tx, payload.card_id);
  if (card.card_type !== "credit" || !card.settlement_account_id) {
    throw new ServiceError(400, "결제 계좌가 연결된 신용카드를 선택해 주세요.");
  }
  if (payload.account_id != null && payload.account_id !== card.settlement_account_id) {
    throw new ServiceError(400, "신용카드에 설정된 결제 계좌에서만 납부할 수 있습니다.");
  }
  if (payload.to_account_id != null) {
    throw new ServiceError(400, "카드대금 납부에는 입금 계좌를 지정할 수 없습니다.");
  }
  const account = await validateCheckingAccount(tx, card.settlement_account_id);
  if (!account.is_active) {
    throw new ServiceError(400, "신용카드의 결제 계좌가 비활성 상태입니다.");
  }

  const category = await tx.category.findFirst({
    where: { type: "card_bill_payment", is_system: true, parent_id: null },
  }) ?? await tx.category.create({
    data: { name: "카드대금 납부", type: "card_bill_payment", is_system: true },
  });
  return {
    type: "card_bill_payment",
    category_id: category.id,
    account_id: card.settlement_account_id,
    to_account_id: null,
    card_id: card.id,
    linked_transaction_id: null,
    exclude_from_stats: false,
  };
}

async function getExpenseCategory(tx: TxClient, categoryId: number, grandfatheredId?: number) {
  const category = await tx.category.findUnique({
    where: { id: categoryId },
    include: { parent: true },
  });
  if (!category) {
    throw new ServiceError(404, "카테고리를 찾을 수 없습니다.");
  }
  if (category.id !== grandfatheredId && category.name === "카드대금" && category.parent?.name === "생활") {
    throw new ServiceError(400, "카드대금 출금은 카드대금 납부 유형으로 등록해 주세요.");
  }
  return category;
}

export async function resolveCreatePayload(
  tx: TxClient,
  payload: LedgerCreate,
): Promise<ResolvedCreatePayload> {
  if (payload.type !== "reimbursement_in" && payload.linked_transaction_id != null) {
    throw new ServiceError(400, "반환 입금 거래만 원거래에 연결할 수 있습니다.");
  }
  if (payload.type !== "expense" && payload.exclude_from_stats === true) {
    throw new ServiceError(400, "지출 제외 설정은 지출(expense) 거래에만 적용할 수 있습니다.");
  }
  if (payload.type === "card_bill_payment") {
    return resolveCardBillPayment(tx, payload);
  }
  const method = payload.payment_method_id
    ? await tx.paymentMethod.findUnique({ where: { id: payload.payment_method_id } })
    : null;
  const methodName = method?.name ?? null;
  const card = await validateCardPaymentMethod(tx, payload.payment_method_id, payload.card_id);

  if (method?.name === "카드" && !card) {
    throw new ServiceError(400, "카드 결제 시 카드를 선택해 주세요.");
  }

  if (payload.type === "income") {
    if (!payload.category_id) {
      throw new ServiceError(400, "카테고리를 선택해 주세요.");
    }
    const category = await tx.category.findUnique({ where: { id: payload.category_id } });
    if (!category) {
      throw new ServiceError(404, "카테고리를 찾을 수 없습니다.");
    }
    if (!payload.account_id) {
      throw new ServiceError(400, "입금 계좌를 선택해 주세요.");
    }
    await validateAccountForTransfer(tx, payload.account_id);
    return {
      type: "income",
      category_id: category.id,
      account_id: payload.account_id,
      to_account_id: null,
      card_id: null,
      linked_transaction_id: null,
      exclude_from_stats: false,
    };
  }

  if (payload.type === "reimbursement_out") {
    if (!payload.account_id) {
      throw new ServiceError(400, "출금 계좌를 선택해 주세요.");
    }
    await validateAccountForTransfer(tx, payload.account_id);
    const category = await getReimbursementOutCategory(tx);
    return {
      type: "reimbursement_out",
      category_id: category.id,
      account_id: payload.account_id,
      to_account_id: null,
      card_id: null,
      linked_transaction_id: null,
      exclude_from_stats: false,
    };
  }

  if (payload.type === "reimbursement_in") {
    if (!payload.account_id) {
      throw new ServiceError(400, "입금 계좌를 선택해 주세요.");
    }
    await validateAccountForTransfer(tx, payload.account_id);
    const linkedTransactionId = await validateLinkedTransactionForSettlement(
      tx,
      payload.linked_transaction_id,
      payload.amount,
    );
    const category = await getReimbursementInCategory(tx);
    return {
      type: "reimbursement_in",
      category_id: category.id,
      account_id: payload.account_id,
      to_account_id: null,
      card_id: null,
      linked_transaction_id: linkedTransactionId,
      exclude_from_stats: false,
    };
  }

  if (isBankTransferMethod(methodName)) {
    if (!payload.account_id) {
      throw new ServiceError(400, "계좌이체 시 출금 계좌를 선택해 주세요.");
    }
    if (payload.to_account_id) {
      if (payload.type !== "transfer" && payload.type !== "expense") {
        throw new ServiceError(400, "내부 이체는 transfer 유형으로 등록해야 합니다.");
      }
      if (payload.exclude_from_stats === true) {
        throw new ServiceError(400, "지출 제외 설정은 지출(expense) 거래에만 적용할 수 있습니다.");
      }
      const category = await getInternalTransferCategory(tx);
      return {
        type: "transfer",
        category_id: category.id,
        account_id: payload.account_id,
        to_account_id: payload.to_account_id,
        card_id: null,
        linked_transaction_id: null,
        exclude_from_stats: false,
      };
    }
    if (payload.type !== "expense") {
      throw new ServiceError(400, "외부 계좌이체는 지출로 등록해야 합니다.");
    }
    if (!payload.category_id) {
      throw new ServiceError(400, "카테고리를 선택해 주세요.");
    }
    const category = await getExpenseCategory(tx, payload.category_id);
    return {
      type: "expense",
      category_id: category.id,
      account_id: payload.account_id,
      to_account_id: null,
      card_id: null,
      linked_transaction_id: null,
      exclude_from_stats: payload.exclude_from_stats ?? false,
    };
  }

  if (!payload.category_id) {
    throw new ServiceError(400, "카테고리를 선택해 주세요.");
  }
  const category = await getExpenseCategory(tx, payload.category_id);

  // 모임통장 공동 체크카드는 연결 계좌가 없으므로 account_id를 null로 정규화하고,
  // exclude_from_stats 미지정 시 기본 true로 설정해 내 지출 집계 혼입을 방지한다.
  const isGroupCard = Boolean(card?.is_group_card);
  const accountId = isGroupCard ? null : (payload.account_id ?? resolveAccountIdForCard(card));
  const excludeFromStats =
    payload.type === "expense"
      ? (payload.exclude_from_stats ?? isGroupCard)
      : false;
  return {
    type: payload.type,
    category_id: category.id,
    account_id: accountId,
    to_account_id: null,
    card_id: card?.id ?? null,
    linked_transaction_id: null,
    exclude_from_stats: excludeFromStats,
  };
}

async function syncLedgerTags(tx: TxClient, txId: number, tagNames: string[]): Promise<void> {
  await tx.ledgerTransactionTag.deleteMany({ where: { ledger_transaction_id: txId } });
  for (const name of tagNames) {
    const tag = await getOrCreateTag(tx, name);
    await tx.ledgerTransactionTag.create({
      data: { ledger_transaction_id: txId, tag_id: tag.id },
    });
  }
}

export async function createLedgerTransaction(payload: LedgerCreate) {
  return prisma.$transaction(async (tx) => {
    const resolved = await resolveCreatePayload(tx, payload);
    const created = await tx.ledgerTransaction.create({
      data: {
        transaction_date: payload.transaction_date,
        type: resolved.type,
        amount: payload.amount,
        category_id: resolved.category_id,
        payment_method_id:
          resolved.type === "card_bill_payment" ||
          resolved.type === "income" ||
          resolved.type === "reimbursement_out" ||
          resolved.type === "reimbursement_in"
            ? null
            : payload.payment_method_id,
        account_id: resolved.account_id,
        to_account_id: resolved.to_account_id,
        card_id: resolved.card_id,
        linked_transaction_id: resolved.linked_transaction_id,
        merchant: payload.merchant ?? null,
        memo: payload.memo ?? null,
        is_fixed:
          resolved.type === "card_bill_payment" || resolved.exclude_from_stats
            ? false
            : payload.is_fixed,
        exclude_from_stats: resolved.exclude_from_stats,
      },
    });

    if (payload.tag_names.length > 0) {
      await syncLedgerTags(tx, created.id, payload.tag_names);
    }

    const ledgerTx = await tx.ledgerTransaction.findUniqueOrThrow({
      where: { id: created.id },
      include: LEDGER_TX_INCLUDE,
    });

    await applyLedgerBalanceEffects(tx, ledgerTx as LedgerTxWithRelations);

    return tx.ledgerTransaction.findUniqueOrThrow({
      where: { id: created.id },
      include: LEDGER_TX_INCLUDE,
    });
  });
}

export async function updateLedgerTransaction(transactionId: number, payload: LedgerUpdate) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.ledgerTransaction.findUnique({
      where: { id: transactionId },
      include: LEDGER_TX_INCLUDE,
    });
    if (!existing) {
      throw new ServiceError(404, "거래를 찾을 수 없습니다.");
    }

    const { tag_names: tagNames, ...data } = payload;

    // 태그만 단독 변경하는 경우(예: 가계부 원클릭 연말정산 태깅)에는
    // 잔액·계좌·카드 재계산 없이 태그만 안전하게 동기화한다.
    const hasNonTagField = Object.values(data).some((value) => value !== undefined);
    if (!hasNonTagField) {
      if (tagNames != null) {
        await syncLedgerTags(tx, transactionId, tagNames);
      }
      return tx.ledgerTransaction.findUniqueOrThrow({
        where: { id: transactionId },
        include: LEDGER_TX_INCLUDE,
      });
    }

    const isCardBillPayment = existing.type === "card_bill_payment";
    if (payload.type !== undefined && payload.type !== existing.type &&
        (isCardBillPayment || payload.type === "card_bill_payment")) {
      throw new ServiceError(400, "기존 거래를 카드대금 납부로 전환하거나 납부 유형을 변경할 수 없습니다.");
    }
    if (isCardBillPayment && (
      (payload.account_id !== undefined && payload.account_id !== existing.account_id) ||
      (payload.card_id !== undefined && payload.card_id !== existing.card_id) ||
      payload.to_account_id != null
    )) {
      throw new ServiceError(400, "기록된 납부의 신용카드와 결제 계좌는 변경할 수 없습니다.");
    }

    await reverseLedgerBalanceEffects(tx, existing as LedgerTxWithRelations);

    const targetType = data.type !== undefined ? data.type : existing.type;
    const targetDate = data.transaction_date !== undefined ? data.transaction_date : existing.transaction_date;
    const targetAmount = data.amount !== undefined ? data.amount : existing.amount;
    const targetMerchant = data.merchant !== undefined ? (data.merchant?.trim() || null) : existing.merchant;
    const targetMemo = data.memo !== undefined ? (data.memo?.trim() || null) : existing.memo;
    const targetIsFixed = data.is_fixed !== undefined ? data.is_fixed : existing.is_fixed;

    if (targetType !== "reimbursement_in" && data.linked_transaction_id != null) {
      throw new ServiceError(400, "반환 입금 거래만 원거래에 연결할 수 있습니다.");
    }
    if (targetType !== "expense" && data.exclude_from_stats === true) {
      throw new ServiceError(400, "지출 제외 설정은 지출(expense) 거래에만 적용할 수 있습니다.");
    }

    // 이 거래를 참조하는 정산 입금이 있으면 유형 변경과 정산 합계 미만 금액 축소를 차단한다.
    const incomingSettlements = await tx.ledgerTransaction.findMany({
      where: { linked_transaction_id: transactionId, type: "reimbursement_in" },
      select: { amount: true },
    });
    if (incomingSettlements.length > 0) {
      if (targetType !== existing.type) {
        throw new ServiceError(
          409,
          "정산 입금이 연결된 거래는 유형을 변경할 수 없습니다. 연결을 해제한 뒤 변경해 주세요.",
        );
      }
      const settledSum = incomingSettlements.reduce(
        (sum, item) => sum.plus(toDecimal(item.amount)),
        new Decimal(0),
      );
      if (toDecimal(targetAmount).lt(settledSum)) {
        throw new ServiceError(
          400,
          `이미 연결된 정산 합계(${settledSum.toFixed()}원)보다 원거래 금액을 작게 수정할 수 없습니다.`,
        );
      }
    }

    let targetCategoryId: number;
    let targetPaymentMethodId: number | null = null;
    let targetAccountId: number | null = null;
    let targetToAccountId: number | null = null;
    let targetCardId: number | null = null;
    let targetLinkedTransactionId: number | null = null;
    let targetExcludeFromStats = false;

    if (isCardBillPayment) {
      // 카드 설정이 바뀌어도 기존 납부는 당시 결제 계좌를 사용한다.
      targetCategoryId = existing.category_id;
      targetAccountId = existing.account_id;
      targetCardId = existing.card_id;
    } else if (targetType === "transfer") {
      const category = await getInternalTransferCategory(tx);
      targetCategoryId = category.id;

      const bankTransferMethod = await tx.paymentMethod.findFirst({ where: { name: "계좌이체" } });
      targetPaymentMethodId = data.payment_method_id ?? existing.payment_method_id ?? bankTransferMethod?.id ?? null;

      targetAccountId = data.account_id !== undefined ? data.account_id : existing.account_id;
      targetToAccountId = data.to_account_id !== undefined ? data.to_account_id : existing.to_account_id;
      targetCardId = null;

      if (!targetAccountId) {
        throw new ServiceError(400, "출금 계좌를 선택해 주세요.");
      }
      if (!targetToAccountId) {
        throw new ServiceError(400, "입금 계좌를 선택해 주세요.");
      }
      if (targetAccountId === targetToAccountId) {
        throw new ServiceError(400, "출금·입금 계좌가 같을 수 없습니다.");
      }
      await validateAccountForTransfer(tx, targetAccountId);
      await validateAccountForTransfer(tx, targetToAccountId);
    } else if (targetType === "reimbursement_out") {
      const category = await getReimbursementOutCategory(tx);
      targetCategoryId = category.id;
      targetPaymentMethodId = null;
      targetCardId = null;
      targetToAccountId = null;

      targetAccountId = data.account_id !== undefined ? data.account_id : existing.account_id;
      if (!targetAccountId) {
        throw new ServiceError(400, "출금 계좌를 선택해 주세요.");
      }
      await validateAccountForTransfer(tx, targetAccountId);
    } else if (targetType === "reimbursement_in") {
      const category = await getReimbursementInCategory(tx);
      targetCategoryId = category.id;
      targetPaymentMethodId = null;
      targetCardId = null;
      targetToAccountId = null;

      targetAccountId = data.account_id !== undefined ? data.account_id : existing.account_id;
      if (!targetAccountId) {
        throw new ServiceError(400, "입금 계좌를 선택해 주세요.");
      }
      await validateAccountForTransfer(tx, targetAccountId);
      const reqLinkedId =
        data.linked_transaction_id !== undefined
          ? data.linked_transaction_id
          : existing.linked_transaction_id;
      targetLinkedTransactionId = await validateLinkedTransactionForSettlement(
        tx,
        reqLinkedId,
        targetAmount,
        transactionId,
      );
    } else if (targetType === "income") {
      const reqCatId = data.category_id !== undefined ? data.category_id : existing.category_id;
      if (!reqCatId) {
        throw new ServiceError(400, "카테고리를 선택해 주세요.");
      }
      const category = await tx.category.findUnique({ where: { id: reqCatId } });
      if (!category) {
        throw new ServiceError(404, "카테고리를 찾을 수 없습니다.");
      }
      targetCategoryId = category.id;
      targetPaymentMethodId = null;
      targetCardId = null;
      targetToAccountId = null;

      targetAccountId = data.account_id !== undefined ? data.account_id : existing.account_id;
      if (!targetAccountId) {
        throw new ServiceError(400, "입금 계좌를 선택해 주세요.");
      }
      await validateAccountForTransfer(tx, targetAccountId);
    } else {
      // expense
      const reqCatId = data.category_id !== undefined ? data.category_id : existing.category_id;
      if (!reqCatId) {
        throw new ServiceError(400, "카테고리를 선택해 주세요.");
      }
      const category = await getExpenseCategory(
        tx,
        reqCatId,
        existing.type === "expense" ? existing.category_id : undefined,
      );
      targetCategoryId = category.id;

      targetPaymentMethodId = data.payment_method_id !== undefined ? data.payment_method_id : existing.payment_method_id;
      const method = targetPaymentMethodId
        ? await tx.paymentMethod.findUnique({ where: { id: targetPaymentMethodId } })
        : null;

      targetToAccountId = null;

      if (method?.name === "카드") {
        const reqCardId = data.card_id !== undefined ? data.card_id : existing.card_id;
        const card = await validateCardPaymentMethod(tx, targetPaymentMethodId, reqCardId);
        if (!card) {
          throw new ServiceError(400, "카드 결제 시 카드를 선택해 주세요.");
        }
        targetCardId = card.id;
        if (card.is_group_card) {
          targetAccountId = null;
        } else {
          targetAccountId =
            data.account_id !== undefined
              ? data.account_id
              : (existing.card_id === card.id ? existing.account_id : null) ??
                resolveAccountIdForCard(card);
        }
        if (data.exclude_from_stats !== undefined) {
          targetExcludeFromStats = data.exclude_from_stats;
        } else if (existing.card_id !== card.id && card.is_group_card) {
          targetExcludeFromStats = true;
        } else {
          targetExcludeFromStats = existing.exclude_from_stats;
        }
      } else if (isBankTransferMethod(method?.name)) {
        targetCardId = null;
        targetAccountId = data.account_id !== undefined ? data.account_id : existing.account_id;
        if (!targetAccountId) {
          throw new ServiceError(400, "계좌이체 시 출금 계좌를 선택해 주세요.");
        }
        await validateAccountForTransfer(tx, targetAccountId);
        targetExcludeFromStats =
          data.exclude_from_stats !== undefined
            ? data.exclude_from_stats
            : existing.exclude_from_stats;
      } else {
        targetCardId = null;
        targetAccountId = data.account_id !== undefined ? data.account_id : null;
        targetExcludeFromStats =
          data.exclude_from_stats !== undefined
            ? data.exclude_from_stats
            : existing.exclude_from_stats;
      }

      if (incomingSettlements.length > 0 && targetExcludeFromStats) {
        throw new ServiceError(
          409,
          "정산 입금이 연결된 거래는 지출 제외로 전환할 수 없습니다. 연결을 해제한 뒤 변경해 주세요.",
        );
      }
    }

    const updated = await tx.ledgerTransaction.update({
      where: { id: transactionId },
      data: {
        transaction_date: targetDate,
        type: targetType,
        amount: targetAmount,
        category_id: targetCategoryId,
        payment_method_id: targetPaymentMethodId,
        account_id: targetAccountId,
        to_account_id: targetToAccountId,
        card_id: targetCardId,
        linked_transaction_id: targetLinkedTransactionId,
        merchant: targetMerchant,
        memo: targetMemo,
        is_fixed:
          isCardBillPayment ||
          targetType === "transfer" ||
          targetType.startsWith("reimbursement") ||
          targetExcludeFromStats
            ? false
            : targetIsFixed,
        exclude_from_stats: targetExcludeFromStats,
      },
      include: LEDGER_TX_INCLUDE,
    });

    if (tagNames != null) {
      await syncLedgerTags(tx, transactionId, tagNames);
    }

    await applyLedgerBalanceEffects(tx, updated as LedgerTxWithRelations);

    return tx.ledgerTransaction.findUniqueOrThrow({
      where: { id: transactionId },
      include: LEDGER_TX_INCLUDE,
    });
  });
}

export async function deleteLedgerTransaction(transactionId: number): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const existing = await tx.ledgerTransaction.findUnique({
      where: { id: transactionId },
      include: { payment_method: true, card: true },
    });
    if (!existing) {
      throw new ServiceError(404, "거래를 찾을 수 없습니다.");
    }
    await reverseLedgerBalanceEffects(tx, existing as LedgerTxWithRelations);
    // SQLite 외래키 설정에 의존하지 않고 연결된 정산의 원거래 참조를 명시적으로 해제한다.
    await tx.ledgerTransaction.updateMany({
      where: { linked_transaction_id: transactionId },
      data: { linked_transaction_id: null },
    });
    await tx.ledgerTransaction.delete({ where: { id: transactionId } });
  });
}
