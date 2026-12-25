import type { Prisma } from "@prisma/client";
import type { z } from "zod";

import { RECURRING_ITEM_INCLUDE } from "@/lib/api/serializers";
import { prisma } from "@/lib/db";
import { ServiceError } from "@/lib/service-error";
import {
  getInternalTransferCategory,
  validateAccountForTransfer,
} from "@/lib/services/bank-transfers";
import {
  applySqliteDateRange,
  monthSqliteDateBounds,
} from "@/lib/sqlite-date-filter";
import { getQuote, RateLimitError } from "@/lib/external/market-data";
import { ASSET_CLASS_DEPOSIT } from "@/lib/utils";
import type {
  recurringItemCreateSchema,
  recurringItemUpdateSchema,
} from "@/lib/validations/ledger";

type RecurringCreate = z.infer<typeof recurringItemCreateSchema>;
type RecurringUpdate = z.infer<typeof recurringItemUpdateSchema>;
type TxClient = Prisma.TransactionClient;

const ALLOWED_RECURRING_TYPES = new Set(["income", "expense", "transfer"]);

/** 정기 항목의 유형별 필수 값과 시스템 카테고리(내부이체) 연결을 검증·정규화한다. */
async function resolveRecurringItemData(
  tx: TxClient,
  input: {
    type: string;
    category_id?: number | null;
    payment_method_id?: number | null;
    account_id?: number | null;
    to_account_id?: number | null;
    card_id?: number | null;
  },
) {
  if (!ALLOWED_RECURRING_TYPES.has(input.type)) {
    throw new ServiceError(400, "유효하지 않은 정기 항목 유형입니다.");
  }

  if (input.type === "transfer") {
    if (!input.account_id) {
      throw new ServiceError(400, "출금 계좌를 선택해 주세요.");
    }
    if (!input.to_account_id) {
      throw new ServiceError(400, "입금 계좌를 선택해 주세요.");
    }
    if (input.account_id === input.to_account_id) {
      throw new ServiceError(400, "출금·입금 계좌가 같을 수 없습니다.");
    }
    await validateAccountForTransfer(tx, input.account_id);
    await validateAccountForTransfer(tx, input.to_account_id);

    // 적금 등 내 계좌 간 이체는 지출 통계에서 제외되도록 시스템 내부이체 카테고리를 사용한다.
    const category = await getInternalTransferCategory(tx);
    const bankTransferMethod = await tx.paymentMethod.findFirst({
      where: { name: "계좌이체" },
    });

    return {
      type: "transfer" as const,
      category_id: category.id,
      payment_method_id: bankTransferMethod?.id ?? null,
      account_id: input.account_id,
      to_account_id: input.to_account_id,
      card_id: null,
    };
  }

  if (!input.category_id) {
    throw new ServiceError(400, "카테고리를 선택해 주세요.");
  }
  const category = await tx.category.findUnique({ where: { id: input.category_id } });
  if (!category) {
    throw new ServiceError(404, "카테고리를 찾을 수 없습니다.");
  }

  if (input.type === "income") {
    if (input.account_id != null) {
      await validateAccountForTransfer(tx, input.account_id);
    }
    return {
      type: "income" as const,
      category_id: category.id,
      payment_method_id: input.payment_method_id ?? null,
      account_id: input.account_id ?? null,
      to_account_id: null,
      card_id: null,
    };
  }

  if (input.account_id != null) {
    await validateAccountForTransfer(tx, input.account_id);
  }
  return {
    type: "expense" as const,
    category_id: category.id,
    payment_method_id: input.payment_method_id ?? null,
    account_id: input.account_id ?? null,
    to_account_id: null,
    card_id: input.card_id ?? null,
  };
}

export async function createRecurringItem(payload: RecurringCreate) {
  return prisma.$transaction(async (tx) => {
    const resolved = await resolveRecurringItemData(tx, payload);
    return tx.recurringItem.create({
      data: {
        ...resolved,
        amount: payload.amount,
        merchant: payload.merchant?.trim() || null,
        memo: payload.memo?.trim() || null,
        frequency: payload.frequency,
        day_of_month: payload.day_of_month,
      },
      include: RECURRING_ITEM_INCLUDE,
    });
  });
}

export async function updateRecurringItem(itemId: number, payload: RecurringUpdate) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.recurringItem.findUnique({ where: { id: itemId } });
    if (!existing) {
      throw new ServiceError(404, "정기 항목을 찾을 수 없습니다.");
    }

    const resolved = await resolveRecurringItemData(tx, {
      type: payload.type !== undefined ? payload.type : existing.type,
      category_id: payload.category_id !== undefined ? payload.category_id : existing.category_id,
      payment_method_id:
        payload.payment_method_id !== undefined
          ? payload.payment_method_id
          : existing.payment_method_id,
      account_id: payload.account_id !== undefined ? payload.account_id : existing.account_id,
      to_account_id:
        payload.to_account_id !== undefined ? payload.to_account_id : existing.to_account_id,
      card_id: payload.card_id !== undefined ? payload.card_id : existing.card_id,
    });

    return tx.recurringItem.update({
      where: { id: itemId },
      data: {
        ...resolved,
        ...(payload.amount !== undefined ? { amount: payload.amount } : {}),
        ...(payload.merchant !== undefined ? { merchant: payload.merchant?.trim() || null } : {}),
        ...(payload.memo !== undefined ? { memo: payload.memo?.trim() || null } : {}),
        ...(payload.frequency !== undefined ? { frequency: payload.frequency } : {}),
        ...(payload.day_of_month !== undefined ? { day_of_month: payload.day_of_month } : {}),
        ...(payload.is_active !== undefined ? { is_active: payload.is_active } : {}),
      },
      include: RECURRING_ITEM_INCLUDE,
    });
  });
}

export async function refreshPrices(holdingIds?: number[]) {
  const holdings = await prisma.holding.findMany({
    where: {
      quantity: { gt: 0 },
      asset_class: { not: ASSET_CLASS_DEPOSIT },
      ...(holdingIds?.length ? { id: { in: holdingIds } } : {}),
    },
  });

  let updated = 0;
  const failed: Array<{ holding_id: number; symbol: string; reason: string }> = [];

  for (const holding of holdings) {
    try {
      const quote = await getQuote(holding.symbol);
      await prisma.holding.update({
        where: { id: holding.id },
        data: {
          last_market_price: quote.price,
          last_price_updated_at: new Date(),
          ...(quote.name ? { name: quote.name } : {}),
        },
      });
      updated += 1;
    } catch (error) {
      if (error instanceof RateLimitError) {
        failed.push({
          holding_id: holding.id,
          symbol: holding.symbol,
          reason: "시세 서버 요청 한도 초과",
        });
        break;
      }
      failed.push({
        holding_id: holding.id,
        symbol: holding.symbol,
        reason: "시세 조회 실패",
      });
    }
  }

  return { updated, failed };
}

export async function generateRecurringItems(year: number, month: number) {
  const items = await prisma.recurringItem.findMany({
    where: { is_active: true },
    include: {
      category: { include: { parent: true } },
      payment_method: true,
      account: { select: { name: true } },
      to_account: { select: { name: true } },
      card: true,
    },
    orderBy: [{ day_of_month: "asc" }, { id: "asc" }],
  });

  let generated = 0;
  let skipped = 0;
  const results: Array<{
    recurring_item_id: number;
    ledger_transaction_id?: number;
    status: string;
  }> = [];

  const { from, to } = monthSqliteDateBounds(year, month);
  const lastDay = new Date(year, month, 0).getDate();

  for (const item of items) {
    const memo = item.memo ?? (item.type === "transfer" ? "정기 이체" : `정기 ${item.type}`);
    const existing = await prisma.ledgerTransaction.findFirst({
      where: await applySqliteDateRange(
        {
          type: item.type,
          category_id: item.category_id,
          amount: item.amount,
          account_id: item.account_id,
          to_account_id: item.to_account_id,
          memo,
        },
        "ledger_transactions",
        from,
        to,
      ),
    });

    if (existing) {
      skipped += 1;
      results.push({ recurring_item_id: item.id, status: "already_exists" });
      continue;
    }

    // 29~31일 설정 항목은 말일이 짧은 달에서 해당 월의 마지막 날로 보정한다.
    // UTC 자정으로 생성해 KST 등 타임존에서 날짜가 하루 밀리지 않도록 한다.
    const day = Math.min(Math.max(item.day_of_month, 1), lastDay);
    const txDate = new Date(Date.UTC(year, month - 1, day));

    // 계좌 잔액의 이중 증감을 막기 위해 자동 생성은 거래 내역만 기록한다.
    const tx = await prisma.ledgerTransaction.create({
      data: {
        transaction_date: txDate,
        type: item.type,
        amount: item.amount,
        category_id: item.category_id,
        payment_method_id: item.payment_method_id,
        account_id: item.account_id,
        to_account_id: item.to_account_id,
        card_id: item.card_id,
        merchant: item.merchant,
        memo,
        is_fixed: true,
      },
    });

    generated += 1;
    results.push({
      recurring_item_id: item.id,
      ledger_transaction_id: tx.id,
      status: "created",
    });
  }

  return { generated, skipped, items: results };
}
