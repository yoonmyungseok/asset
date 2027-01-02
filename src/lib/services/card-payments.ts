import type { Card, Prisma } from "@/generated/prisma/client";
import Decimal from "decimal.js";

import { toDecimal } from "@/lib/decimal";
import { ServiceError } from "@/lib/service-error";

type TxClient = Prisma.TransactionClient;

export async function validateCardForExpense(tx: TxClient, cardId: number): Promise<Card> {
  const card = await tx.card.findUnique({ where: { id: cardId } });
  if (!card || !card.is_active) {
    throw new ServiceError(404, "카드를 찾을 수 없습니다.");
  }
  if (card.card_type === "debit") {
    // 모임통장 공동 체크카드는 연결 계좌 없이 승인·소득공제만 기록한다(A안).
    if (card.is_group_card) {
      return card;
    }
    if (!card.linked_account_id) {
      throw new ServiceError(400, "체크카드에 연결된 계좌가 없습니다.");
    }
    const account = await tx.account.findUnique({ where: { id: card.linked_account_id } });
    if (!account || !account.is_active) {
      throw new ServiceError(400, "체크카드에 연결된 계좌를 찾을 수 없습니다.");
    }
  } else if (card.card_type === "credit") {
    if (!card.linked_liability_id) {
      throw new ServiceError(400, "신용카드에 연결된 부채가 없습니다.");
    }
    const liability = await tx.liability.findUnique({ where: { id: card.linked_liability_id } });
    if (!liability || !liability.is_active) {
      throw new ServiceError(400, "신용카드에 연결된 부채를 찾을 수 없습니다.");
    }
  } else {
    throw new ServiceError(400, "지원하지 않는 카드 유형입니다.");
  }
  return card;
}

export async function applyCardExpense(
  tx: TxClient,
  card: Card,
  amount: Decimal.Value,
): Promise<number | null> {
  const expenseAmount = toDecimal(amount);
  if (card.card_type === "debit") {
    if (card.is_group_card) {
      return null;
    }
    const account = await tx.account.findUnique({ where: { id: card.linked_account_id! } });
    if (!account) {
      throw new ServiceError(400, "체크카드에 연결된 계좌를 찾을 수 없습니다.");
    }
    await tx.account.update({
      where: { id: account.id },
      data: { cash_balance: toDecimal(account.cash_balance).minus(expenseAmount) },
    });
    return card.linked_account_id;
  }

  const liability = await tx.liability.findUnique({ where: { id: card.linked_liability_id! } });
  if (!liability) {
    throw new ServiceError(400, "신용카드에 연결된 부채를 찾을 수 없습니다.");
  }
  await tx.liability.update({
    where: { id: liability.id },
    data: { current_balance: toDecimal(liability.current_balance).plus(expenseAmount) },
  });
  await tx.liabilityTransaction.create({
    data: {
      liability_id: liability.id,
      transaction_date: new Date(),
      type: "charge",
      amount: expenseAmount,
      memo: "카드 지출",
    },
  });
  return null;
}

export async function reverseCardExpense(
  tx: TxClient,
  card: Card,
  amount: Decimal.Value,
): Promise<void> {
  const expenseAmount = toDecimal(amount);
  if (card.card_type === "debit") {
    if (card.is_group_card) {
      return;
    }
    const account = await tx.account.findUnique({ where: { id: card.linked_account_id! } });
    if (!account) {
      return;
    }
    await tx.account.update({
      where: { id: account.id },
      data: { cash_balance: toDecimal(account.cash_balance).plus(expenseAmount) },
    });
    return;
  }

  const liability = await tx.liability.findUnique({ where: { id: card.linked_liability_id! } });
  if (!liability) {
    return;
  }
  await tx.liability.update({
    where: { id: liability.id },
    data: { current_balance: toDecimal(liability.current_balance).minus(expenseAmount) },
  });
  await tx.liabilityTransaction.create({
    data: {
      liability_id: liability.id,
      transaction_date: new Date(),
      type: "payment",
      amount: expenseAmount,
      memo: "카드 지출 취소",
    },
  });
}

export function resolveAccountIdForCard(card: Card | null): number | null {
  if (!card) {
    return null;
  }
  if (card.card_type === "debit") {
    return card.is_group_card ? null : card.linked_account_id;
  }
  return null;
}

export async function validateCheckingAccount(tx: TxClient, accountId: number) {
  const account = await tx.account.findFirst({
    where: {
      id: accountId,
      is_active: true,
      account_type: { code: "CHECKING" },
    },
  });
  if (!account) {
    throw new ServiceError(400, "입출금 계좌만 연결할 수 있습니다.");
  }
  return account;
}
