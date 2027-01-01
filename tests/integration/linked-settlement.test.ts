import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { GET as listBudgets, POST as upsertBudget } from "@/app/api/v1/budgets/route";
import {
  GET as listLedgerTransactions,
  POST as createLedgerTx,
} from "@/app/api/v1/ledger-transactions/route";
import {
  DELETE as deleteLedgerTx,
  PATCH as updateLedgerTx,
} from "@/app/api/v1/ledger-transactions/[transactionId]/route";
import { GET as getLedgerSummary } from "@/app/api/v1/ledger-transactions/summary/route";
import { GET as getTaxCardTracker } from "@/app/api/v1/tax/card-tracker/route";
import { prisma } from "@/lib/db";
import { runTaxCardSeed } from "../../prisma/seed";
import { getAccountTypeId, getCategoryId, getPaymentMethodId } from "../helpers/seed-ids";

async function createCheckingAccount(name = "입출금통장", initialBalance = 100_000) {
  const checkingTypeId = await getAccountTypeId("CHECKING");
  return prisma.account.create({
    data: {
      account_type_id: checkingTypeId,
      name,
      cash_balance: initialBalance,
    },
  });
}

async function postTx(body: Record<string, unknown>) {
  return createLedgerTx(
    new NextRequest("http://localhost:4000/api/v1/ledger-transactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

async function patchTx(id: number, body: Record<string, unknown>) {
  return updateLedgerTx(
    new NextRequest(`http://localhost:4000/api/v1/ledger-transactions/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ transactionId: String(id) }) },
  );
}

async function delTx(id: number) {
  return deleteLedgerTx(
    new NextRequest(`http://localhost:4000/api/v1/ledger-transactions/${id}`, {
      method: "DELETE",
    }),
    { params: Promise.resolve({ transactionId: String(id) }) },
  );
}

describe("더치페이 원거래 연결 S3 통합 테스트", () => {
  it("거래 CRUD 검증(404/400/409), 직렬화(settled_amount·net_amount), 원거래 삭제 시 미연결 전환을 보장한다", async () => {
    const account = await createCheckingAccount("생활비통장", 100_000);
    const foodId = await getCategoryId("외식", "식비");
    const incomeCatId = await getCategoryId("급여");
    const transferMethodId = await getPaymentMethodId("계좌이체");

    // 1) 원거래 지출 20,000원 생성 (잔액 100,000 -> 80,000)
    const expRes = await postTx({
      transaction_date: "2027-01-10",
      type: "expense",
      amount: 20_000,
      category_id: foodId,
      payment_method_id: transferMethodId,
      account_id: account.id,
      merchant: "점심식당",
    });
    expect(expRes.status).toBe(201);
    const expense = (await expRes.json()) as { id: number };

    // 2) 비정산 유형(expense)에 linked_transaction_id 지정 시 400
    const badExpenseRes = await postTx({
      transaction_date: "2027-01-10",
      type: "expense",
      amount: 5_000,
      category_id: foodId,
      payment_method_id: transferMethodId,
      account_id: account.id,
      linked_transaction_id: expense.id,
    });
    expect(badExpenseRes.status).toBe(400);

    // 3) 미존재 원거래 연결 시 404
    const notFoundRes = await postTx({
      transaction_date: "2027-01-10",
      type: "reimbursement_in",
      amount: 10_000,
      account_id: account.id,
      linked_transaction_id: 999_999,
    });
    expect(notFoundRes.status).toBe(404);

    // 4) 허용 불가 유형(income)에 연결 시 400
    const incRes = await postTx({
      transaction_date: "2027-01-10",
      type: "income",
      amount: 50_000,
      category_id: incomeCatId,
      account_id: account.id,
    });
    expect(incRes.status).toBe(201);
    const incomeTx = (await incRes.json()) as { id: number };

    const badTargetRes = await postTx({
      transaction_date: "2027-01-10",
      type: "reimbursement_in",
      amount: 10_000,
      account_id: account.id,
      linked_transaction_id: incomeTx.id,
    });
    expect(badTargetRes.status).toBe(400);

    // 5) 정상 정산 입금 10,000원 연결 (잔액 130,000 -> 140,000)
    const settleRes = await postTx({
      transaction_date: "2027-01-11",
      type: "reimbursement_in",
      amount: 10_000,
      account_id: account.id,
      linked_transaction_id: expense.id,
      merchant: "친구A",
    });
    expect(settleRes.status).toBe(201);
    const settlement = (await settleRes.json()) as {
      id: number;
      linked_transaction_id: number | null;
      linked_transaction_summary: { id: number; amount: string; merchant: string | null } | null;
    };
    expect(settlement.linked_transaction_id).toBe(expense.id);
    expect(settlement.linked_transaction_summary?.id).toBe(expense.id);
    expect(settlement.linked_transaction_summary?.amount).toBe("20000");

    // 6) 누적 초과 정산 (10,000 + 15,000 > 20,000) → 400
    const overSettleRes = await postTx({
      transaction_date: "2027-01-12",
      type: "reimbursement_in",
      amount: 15_000,
      account_id: account.id,
      linked_transaction_id: expense.id,
    });
    expect(overSettleRes.status).toBe(400);

    // 7) 자기 참조 PATCH → 400
    const selfRefRes = await patchTx(settlement.id, {
      linked_transaction_id: settlement.id,
    });
    expect(selfRefRes.status).toBe(400);

    // 8) 원거래 금액을 연결 정산 합계(10,000)보다 작게 수정 → 400
    const shrinkRes = await patchTx(expense.id, { amount: 5_000 });
    expect(shrinkRes.status).toBe(400);

    // 9) 정산 연결된 원거래 유형 변경 → 409
    const typeChangeRes = await patchTx(expense.id, {
      type: "income",
      category_id: incomeCatId,
    });
    expect(typeChangeRes.status).toBe(409);

    // 10) 거래 목록 조회 시 settled_amount·settlement_count·net_amount 확인
    const listRes = await listLedgerTransactions(
      new NextRequest("http://localhost:4000/api/v1/ledger-transactions?from_date=2027-01-01&to_date=2027-01-31"),
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      items: Array<{
        id: number;
        settled_amount: string;
        settlement_count: number;
        net_amount: string;
      }>;
    };
    const expenseRow = listBody.items.find((row) => row.id === expense.id)!;
    expect(expenseRow.settled_amount).toBe("10000");
    expect(expenseRow.settlement_count).toBe(1);
    expect(expenseRow.net_amount).toBe("10000");

    // 11) 정산 연결 해제(null) 후 재연결 허용
    const unlinkRes = await patchTx(settlement.id, { linked_transaction_id: null });
    expect(unlinkRes.status).toBe(200);
    expect(((await unlinkRes.json()) as { linked_transaction_id: number | null }).linked_transaction_id).toBeNull();

    const relinkRes = await patchTx(settlement.id, { linked_transaction_id: expense.id });
    expect(relinkRes.status).toBe(200);
    expect(((await relinkRes.json()) as { linked_transaction_id: number | null }).linked_transaction_id).toBe(expense.id);

    // 12) 원거래 삭제 시 정산 거래는 삭제되지 않고 linked_transaction_id=null로 보존, 입금 계좌 잔액도 정산분 유지
    const deleteRes = await delTx(expense.id);
    expect(deleteRes.status).toBe(204);

    const remainingSettlement = await prisma.ledgerTransaction.findUniqueOrThrow({
      where: { id: settlement.id },
    });
    expect(remainingSettlement.linked_transaction_id).toBeNull();

    // 잔액 확인: 초기 100,000 - 지출 20,000 + 수입 50,000 + 정산 10,000 + 지출삭제복구 20,000 = 160,000
    const updatedAccount = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(Number(updatedAccount.cash_balance)).toBe(160_000);
  });

  it("월 경계 더치페이·혼합 상계 해소·summary/budgets basis=gross|net 전환 및 연말정산 무영향을 검증한다", async () => {
    await runTaxCardSeed(prisma);
    const account = await createCheckingAccount("주거래", 500_000);
    const foodParentId = await getCategoryId("식비");
    const foodLeafId = await getCategoryId("외식", "식비");
    const transferMethodId = await getPaymentMethodId("계좌이체");

    // 2027년 1월 식비 예산 15,000원 설정
    const budgetRes = await upsertBudget(
      new NextRequest("http://localhost:4000/api/v1/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category_id: foodParentId,
          year: 2027,
          month: 1,
          amount: 15_000,
        }),
      }),
    );
    expect(budgetRes.status).toBe(200);

    // 1월 31일 식비 20,000원 결제 (#현금영수증 태그 포함 → 연말정산 DEBIT_CASH 대상)
    const expRes = await postTx({
      transaction_date: "2027-01-31",
      type: "expense",
      amount: 20_000,
      category_id: foodLeafId,
      payment_method_id: transferMethodId,
      account_id: account.id,
      tag_names: ["현금영수증"],
    });
    expect(expRes.status).toBe(201);
    const expense = (await expRes.json()) as { id: number };

    // 1월 미회수 반환예정 50,000원 (기존 상계 버그 재현 조건)
    const outRes = await postTx({
      transaction_date: "2027-01-20",
      type: "reimbursement_out",
      amount: 50_000,
      account_id: account.id,
    });
    expect(outRes.status).toBe(201);

    // 2월 2일 더치페이 정산 10,000원 입금 (1월 식비 원거래에 연결)
    const settleRes = await postTx({
      transaction_date: "2027-02-02",
      type: "reimbursement_in",
      amount: 10_000,
      account_id: account.id,
      linked_transaction_id: expense.id,
    });
    expect(settleRes.status).toBe(201);

    // 1월 budgets: gross(초과) vs net(해소)
    const budgetGrossRes = await listBudgets(
      new NextRequest("http://localhost:4000/api/v1/budgets?year=2027&month=1&basis=gross"),
    );
    expect(budgetGrossRes.status).toBe(200);
    const budgetGross = (await budgetGrossRes.json()) as {
      basis: string;
      items: Array<{ category_name: string; spent: string; is_overrun: boolean }>;
    };
    expect(budgetGross.basis).toBe("gross");
    expect(budgetGross.items[0].spent).toBe("20000");
    expect(budgetGross.items[0].is_overrun).toBe(true);

    const budgetNetRes = await listBudgets(
      new NextRequest("http://localhost:4000/api/v1/budgets?year=2027&month=1&basis=net"),
    );
    expect(budgetNetRes.status).toBe(200);
    const budgetNet = (await budgetNetRes.json()) as {
      basis: string;
      unallocated_reimbursement_offset: string;
      items: Array<{ category_name: string; spent: string; is_overrun: boolean }>;
    };
    expect(budgetNet.basis).toBe("net");
    expect(budgetNet.unallocated_reimbursement_offset).toBe("0");
    expect(budgetNet.items[0].spent).toBe("10000");
    expect(budgetNet.items[0].is_overrun).toBe(false);

    // 잘못된 basis → 422
    const invalidBasisRes = await listBudgets(
      new NextRequest("http://localhost:4000/api/v1/budgets?year=2027&month=1&basis=invalid"),
    );
    expect(invalidBasisRes.status).toBe(422);

    // 1월 summary (gross vs net)
    const summaryGrossRes = await getLedgerSummary(
      new NextRequest("http://localhost:4000/api/v1/ledger-transactions/summary?year=2027&month=1&basis=gross"),
    );
    expect(summaryGrossRes.status).toBe(200);
    const summaryGross = (await summaryGrossRes.json()) as {
      basis: string;
      total_expense: string;
      net_expense: string;
      linked_reimbursement_in_total: string;
      by_category: Array<{ category_name: string; amount: string }>;
      by_category_net: Array<{ category_name: string; amount: string }>;
      deficit_response: { budget_overruns: { items: Array<{ category_key: string }> } };
    };
    expect(summaryGross.basis).toBe("gross");
    expect(summaryGross.total_expense).toBe("20000");
    expect(summaryGross.linked_reimbursement_in_total).toBe("10000");
    expect(summaryGross.net_expense).toBe("10000");
    expect(summaryGross.by_category.find((c) => c.category_name === "식비")?.amount).toBe("20000");
    expect(summaryGross.by_category_net.find((c) => c.category_name === "식비")?.amount).toBe("10000");
    expect(summaryGross.deficit_response.budget_overruns.items).toHaveLength(1);

    const summaryNetRes = await getLedgerSummary(
      new NextRequest("http://localhost:4000/api/v1/ledger-transactions/summary?year=2027&month=1&basis=net"),
    );
    expect(summaryNetRes.status).toBe(200);
    const summaryNet = (await summaryNetRes.json()) as {
      basis: string;
      deficit_response: { budget_overruns: { items: unknown[]; skipped_reason: string | null } };
    };
    expect(summaryNet.basis).toBe("net");
    expect(summaryNet.deficit_response.budget_overruns.items).toEqual([]);
    expect(summaryNet.deficit_response.budget_overruns.skipped_reason).toBe("NO_OVERRUN");

    // 2월 summary: 2월 입금된 10,000원은 1월 원거래 귀속이므로 2월 실소비에 중복 차감되지 않음
    const febSummaryRes = await getLedgerSummary(
      new NextRequest("http://localhost:4000/api/v1/ledger-transactions/summary?year=2027&month=2"),
    );
    expect(febSummaryRes.status).toBe(200);
    const febSummary = (await febSummaryRes.json()) as {
      total_expense: string;
      net_expense: string;
      unlinked_reimbursement_offset: string;
    };
    expect(febSummary.total_expense).toBe("0");
    expect(febSummary.net_expense).toBe("0");
    expect(febSummary.unlinked_reimbursement_offset).toBe("0");

    // 연말정산 카드 트래커: 정산 입금과 무관하게 결제 총액 20,000원 유지
    const taxRes = await getTaxCardTracker(
      new NextRequest("http://localhost:4000/api/v1/tax/card-tracker?year=2027"),
    );
    expect(taxRes.status).toBe(200);
    const taxBody = (await taxRes.json()) as { eligible_total: string };
    expect(taxBody.eligible_total).toBe("20000");
  });
});
