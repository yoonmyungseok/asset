import { describe, expect, it } from "vitest";

import type { LedgerTransaction } from "@/types/api";

import { apiClient } from "../helpers/api-client";
import { getAccountTypeId, getCategoryId, getPaymentMethodId } from "../helpers/seed-ids";

const date = "2026-10-01";
const summaryUrl = "/api/v1/ledger-transactions/summary?year=2026&month=10";

async function createCheckingAccount(name: string) {
  const response = await apiClient.post("/api/v1/accounts", {
    json: { account_type_id: await getAccountTypeId("CHECKING"), name, cash_balance: 200000 },
  });
  expect(response.status).toBe(201);
  return (await response.json<{ id: number }>()).id;
}

async function arrangeCreditCard() {
  const accountId = await createCheckingAccount("원래 결제 계좌");
  const cardResponse = await apiClient.post("/api/v1/cards", {
    json: { name: "테스트 신용카드", card_type: "credit", settlement_account_id: accountId },
  });
  expect(cardResponse.status).toBe(201);
  const card = await cardResponse.json<{ id: number; linked_liability_id: number }>();
  const usageResponse = await apiClient.post("/api/v1/ledger-transactions", {
    json: {
      type: "expense",
      transaction_date: date,
      amount: 30000,
      payment_method_id: await getPaymentMethodId("카드"),
      category_id: await getCategoryId("외식", "식비"),
      card_id: card.id,
    },
  });
  expect(usageResponse.status).toBe(201);
  const usage = await usageResponse.json<LedgerTransaction>();
  return { accountId, card, usage };
}

async function balances(accountId: number, liabilityId: number) {
  const { prisma } = await import("@/lib/db");
  const account = await prisma.account.findUniqueOrThrow({ where: { id: accountId } });
  const liability = await prisma.liability.findUniqueOrThrow({ where: { id: liabilityId } });
  return [Number(account.cash_balance), Number(liability.current_balance)];
}

function billPayload(cardId: number, amount: number, transactionDate = "2026-10-21") {
  return { type: "card_bill_payment", card_id: cardId, amount, transaction_date: transactionDate };
}

describe("카드대금 납부", () => {
  it.each(["2026-10-21", "2026-11-21"])("납부일 %s에는 계좌와 카드 부채만 줄인다", async (paymentDate) => {
    const { accountId, card } = await arrangeCreditCard();
    const result = await apiClient.post("/api/v1/ledger-transactions", {
      json: billPayload(card.id, 30000, paymentDate),
    });
    expect(result.status).toBe(201);
    expect(await result.json<LedgerTransaction>()).toMatchObject({
      type: "card_bill_payment",
      category: { name: "카드대금 납부" },
      account_id: accountId,
      card: { id: card.id },
      is_fixed: false,
    });
    expect(await balances(accountId, card.linked_liability_id)).toEqual([170000, 0]);

    const summary = await (await apiClient.get(summaryUrl)).json<{
      total_expense: string;
      net_expense: string;
      by_card: Array<{ card_id: number; amount: string }>;
    }>();
    expect([Number(summary.total_expense), Number(summary.net_expense)]).toEqual([30000, 30000]);
    expect(summary.by_card).toHaveLength(1);
    expect(summary.by_card[0].card_id).toBe(card.id);
    expect(Number(summary.by_card[0].amount)).toBe(30000);
    const nextMonth = await (
      await apiClient.get("/api/v1/ledger-transactions/summary?year=2026&month=11")
    ).json<{ total_expense: string }>();
    expect(Number(nextMonth.total_expense)).toBe(0);

    const list = await (
      await apiClient.get(`/api/v1/ledger-transactions?account_id=${accountId}&type=card_bill_payment`)
    ).json<{ total: number }>();
    expect(list.total).toBe(1);
  });

  it("입력 오류와 기존 지출 전환 요청은 거래와 잔액을 보존한다", async () => {
    const { accountId, card, usage } = await arrangeCreditCard();
    const otherAccountId = await createCheckingAccount("다른 계좌");
    const debitResponse = await apiClient.post("/api/v1/cards", {
      json: { name: "체크카드", card_type: "debit", linked_account_id: accountId },
    });
    expect(debitResponse.status).toBe(201);
    const debit = await debitResponse.json<{ id: number }>();
    const validPayload = billPayload(card.id, 30000);
    for (const invalidPayload of [
      { ...validPayload, account_id: otherAccountId },
      { ...validPayload, to_account_id: otherAccountId },
      { ...validPayload, card_id: debit.id },
      { ...validPayload, amount: 0 },
      { ...validPayload, amount: 30001 },
    ]) {
      const response = await apiClient.post("/api/v1/ledger-transactions", { json: invalidPayload });
      expect(response.status).toBe(400);
    }

    const failedConversion = await apiClient.patch(`/api/v1/ledger-transactions/${usage.id}`, {
      json: { type: "card_bill_payment" },
    });
    expect(failedConversion.status).toBe(400);
    expect(await balances(accountId, card.linked_liability_id)).toEqual([200000, 30000]);
    const list = await (await apiClient.get("/api/v1/ledger-transactions")).json<{
      items: LedgerTransaction[];
    }>();
    expect(list.items).toEqual([usage]);
  });

  it("새 카드대금 지출 등록은 차단하고 과거에 등록된 지출은 유지한다", async () => {
    const { prisma } = await import("@/lib/db");
    const categoryId = await getCategoryId("카드대금", "생활");
    const accountId = await createCheckingAccount("과거 납부 출금 계좌");
    const paymentMethodId = await getPaymentMethodId("계좌이체");
    const historicalPayment = {
      type: "expense",
      transaction_date: new Date(date),
      amount: 30000,
      category_id: categoryId,
      payment_method_id: paymentMethodId,
      account_id: accountId,
    };

    const result = await apiClient.post("/api/v1/ledger-transactions", { json: historicalPayment });
    expect(result.status).toBe(400);
    expect(await prisma.ledgerTransaction.count()).toBe(0);

    const legacy = await prisma.ledgerTransaction.create({ data: historicalPayment });
    const edit = await apiClient.patch(`/api/v1/ledger-transactions/${legacy.id}`, {
      json: { memo: "기존 지출 확인" },
    });
    expect(edit.status).toBe(200);
    expect(await edit.json<LedgerTransaction>()).toMatchObject({
      type: "expense",
      category: { id: categoryId },
      memo: "기존 지출 확인",
    });
    const summary = await (await apiClient.get(summaryUrl)).json<{ total_expense: string }>();
    expect(Number(summary.total_expense)).toBe(30000);
  });

  it("결제 계좌를 바꾼 뒤에도 납부 수정과 삭제는 원래 계좌를 사용한다", async () => {
    const { accountId, card } = await arrangeCreditCard();
    const billResponse = await apiClient.post("/api/v1/ledger-transactions", {
      json: billPayload(card.id, 25000),
    });
    expect(billResponse.status).toBe(201);
    const bill = await billResponse.json<LedgerTransaction>();
    const billUrl = `/api/v1/ledger-transactions/${bill.id}`;

    const otherAccountId = await createCheckingAccount("새 결제 계좌");
    expect((await apiClient.patch(`/api/v1/cards/${card.id}`, {
      json: { settlement_account_id: otherAccountId },
    })).status).toBe(200);

    expect((await apiClient.delete(`/api/v1/accounts/${accountId}`)).status).toBe(400);
    expect((await apiClient.delete(`/api/v1/liabilities/${card.linked_liability_id}`)).status).toBe(400);

    expect((await apiClient.patch(billUrl, { json: { amount: 30001 } })).status).toBe(400);
    expect(await balances(accountId, card.linked_liability_id)).toEqual([175000, 5000]);
    expect((await apiClient.patch(billUrl, { json: { amount: 20000, account_id: otherAccountId } })).status).toBe(400);
    const edited = await apiClient.patch(billUrl, { json: { amount: 20000, memo: "일부 납부" } });
    expect(edited.status).toBe(200);
    expect(await edited.json<LedgerTransaction>()).toMatchObject({ account_id: accountId, memo: "일부 납부" });
    expect(await balances(accountId, card.linked_liability_id)).toEqual([180000, 10000]);
    expect((await apiClient.delete(billUrl)).status).toBe(204);
    expect(await balances(accountId, card.linked_liability_id)).toEqual([200000, 30000]);
    expect(await balances(otherAccountId, card.linked_liability_id)).toEqual([200000, 30000]);
  });
});
