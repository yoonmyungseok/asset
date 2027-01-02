import Decimal from "decimal.js";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { GET as listBudgets, POST as upsertBudget } from "@/app/api/v1/budgets/route";
import { POST as createCard } from "@/app/api/v1/cards/route";
import { PATCH as updateCard } from "@/app/api/v1/cards/[cardId]/route";
import { GET as getCashflowTrend } from "@/app/api/v1/dashboard/cashflow-trend/route";
import { GET as getDashboardOverview } from "@/app/api/v1/dashboard/overview/route";
import { POST as createLedgerTx } from "@/app/api/v1/ledger-transactions/route";
import {
  DELETE as deleteLedgerTx,
  PATCH as updateLedgerTx,
} from "@/app/api/v1/ledger-transactions/[transactionId]/route";
import { GET as getLedgerSummary } from "@/app/api/v1/ledger-transactions/summary/route";
import { GET as getTaxCardTracker } from "@/app/api/v1/tax/card-tracker/route";
import { prisma } from "@/lib/db";
import { sumExpensesForRecentMonths } from "@/lib/services/dashboard-insights";
import { compareTaxCardWithHometax } from "@/lib/services/tax-card-reconcile";
import { getTaxCardTracker as getTaxCardTrackerService } from "@/lib/services/tax-card-tracker";
import { runTaxCardSeed } from "../../prisma/seed";
import { getAccountTypeId, getCategoryId, getPaymentMethodId } from "../helpers/seed-ids";

async function createCheckingAccount(name = "생활비통장", initialBalance = 1_000_000) {
  const checkingTypeId = await getAccountTypeId("CHECKING");
  return prisma.account.create({
    data: {
      account_type_id: checkingTypeId,
      name,
      cash_balance: initialBalance,
    },
  });
}

async function postCard(body: Record<string, unknown>) {
  return createCard(
    new NextRequest("http://localhost:4000/api/v1/cards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

async function patchCard(cardId: number, body: Record<string, unknown>) {
  return updateCard(
    new NextRequest(`http://localhost:4000/api/v1/cards/${cardId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ cardId: String(cardId) }) },
  );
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

describe("모임통장 공동 체크카드(S2~S3) 통합 테스트", () => {
  it("카드 CRUD 검증: 모임 체크카드 무계좌 허용·신용카드/계좌지정 차단(400)·거래 존재 시 변경 차단(409)", async () => {
    const account = await createCheckingAccount("주거래", 500_000);
    const foodId = await getCategoryId("외식", "식비");
    const cardMethodId = await getPaymentMethodId("카드");

    // 1) 신용카드에 is_group_card=true 차단(400)
    const badCredit = await postCard({
      name: "신용모임",
      card_type: "credit",
      is_group_card: true,
      settlement_account_id: account.id,
    });
    expect(badCredit.status).toBe(400);

    // 2) 모임 체크카드에 linked_account_id 동시 지정 차단(400)
    const badGroupWithAccount = await postCard({
      name: "토스모임카드",
      card_type: "debit",
      is_group_card: true,
      linked_account_id: account.id,
    });
    expect(badGroupWithAccount.status).toBe(400);

    // 3) 일반 체크카드 계좌 누락 차단(400)
    const badNormalDebit = await postCard({
      name: "일반체크",
      card_type: "debit",
    });
    expect(badNormalDebit.status).toBe(400);

    // 4) 모임 체크카드(linked_account_id 없음) 생성 성공(201)
    const groupRes = await postCard({
      name: "토스 모임카드",
      card_type: "debit",
      is_group_card: true,
      institution: "토스뱅크",
      last_four: "1234",
    });
    expect(groupRes.status).toBe(201);
    const groupCard = (await groupRes.json()) as {
      id: number;
      is_group_card: boolean;
      linked_account_id: number | null;
    };
    expect(groupCard.is_group_card).toBe(true);
    expect(groupCard.linked_account_id).toBeNull();

    // 5) 거래가 없는 일반 체크카드는 모임카드로 전환 가능(linked_account_id 자동 null)
    const normalRes = await postCard({
      name: "전환용체크",
      card_type: "debit",
      linked_account_id: account.id,
    });
    expect(normalRes.status).toBe(201);
    const normalCard = (await normalRes.json()) as { id: number };

    const switchedRes = await patchCard(normalCard.id, { is_group_card: true });
    expect(switchedRes.status).toBe(200);
    const switchedBody = (await switchedRes.json()) as {
      is_group_card: boolean;
      linked_account_id: number | null;
    };
    expect(switchedBody.is_group_card).toBe(true);
    expect(switchedBody.linked_account_id).toBeNull();

    // 일반 체크카드로 복귀 시 계좌 누락은 400, 계좌 지정 시 200
    expect((await patchCard(normalCard.id, { is_group_card: false })).status).toBe(400);
    const restoredRes = await patchCard(normalCard.id, {
      is_group_card: false,
      linked_account_id: account.id,
    });
    expect(restoredRes.status).toBe(200);

    // 6) 거래가 1건이라도 연결된 카드는 is_group_card 변경 불가(409)
    const txRes = await postTx({
      transaction_date: "2027-01-10",
      type: "expense",
      amount: 30_000,
      category_id: foodId,
      payment_method_id: cardMethodId,
      card_id: groupCard.id,
    });
    expect(txRes.status).toBe(201);

    const conflictRes = await patchCard(groupCard.id, {
      is_group_card: false,
      linked_account_id: account.id,
    });
    expect(conflictRes.status).toBe(409);
  });

  it("거래 CRUD 검증: 모임카드 자동 지출제외·잔액 무영향·카드 전환 복원·비지출/정산 연결 경계 차단", async () => {
    const account = await createCheckingAccount("개인계좌", 500_000);
    const otherAccount = await createCheckingAccount("비상금계좌", 100_000);
    const foodId = await getCategoryId("외식", "식비");
    const incomeCatId = await getCategoryId("급여");
    const cardMethodId = await getPaymentMethodId("카드");
    const transferMethodId = await getPaymentMethodId("계좌이체");

    const groupCard = (await (
      await postCard({ name: "토스 모임카드", card_type: "debit", is_group_card: true })
    ).json()) as { id: number };
    const personalCard = (await (
      await postCard({
        name: "개인 체크카드",
        card_type: "debit",
        linked_account_id: account.id,
      })
    ).json()) as { id: number };

    // 1) 모임카드 결제 시 exclude_from_stats 미지정 → 자동 true, account_id null, is_fixed false, 계좌 잔액 무변동
    const groupTxRes = await postTx({
      transaction_date: "2027-01-12",
      type: "expense",
      amount: 60_000,
      category_id: foodId,
      payment_method_id: cardMethodId,
      card_id: groupCard.id,
      account_id: account.id,
      is_fixed: true,
    });
    expect(groupTxRes.status).toBe(201);
    const groupTx = (await groupTxRes.json()) as {
      id: number;
      exclude_from_stats: boolean;
      account_id: number | null;
      is_fixed: boolean;
      card: { is_group_card: boolean } | null;
    };
    expect(groupTx.exclude_from_stats).toBe(true);
    expect(groupTx.account_id).toBeNull();
    expect(groupTx.is_fixed).toBe(false);
    expect(groupTx.card?.is_group_card).toBe(true);

    let refreshedAcc = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(new Decimal(refreshedAcc.cash_balance.toString()).toFixed()).toBe("500000");

    // 2) 모임카드 거래 금액 수정·삭제해도 잔액 무변동
    const updatedGroupTx = await patchTx(groupTx.id, { amount: 75_000 });
    expect(updatedGroupTx.status).toBe(200);
    refreshedAcc = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(new Decimal(refreshedAcc.cash_balance.toString()).toFixed()).toBe("500000");

    // 3) 지출 제외 거래에는 정산 입금(reimbursement_in) 연결 불가(400)
    const badSettlement = await postTx({
      transaction_date: "2027-01-13",
      type: "reimbursement_in",
      amount: 20_000,
      account_id: account.id,
      linked_transaction_id: groupTx.id,
    });
    expect(badSettlement.status).toBe(400);

    // 4) 비지출 유형(income·reimbursement_out·내부이체)에 exclude_from_stats=true 차단(400)
    expect(
      (
        await postTx({
          transaction_date: "2027-01-12",
          type: "income",
          amount: 10_000,
          category_id: incomeCatId,
          account_id: account.id,
          exclude_from_stats: true,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postTx({
          transaction_date: "2027-01-12",
          type: "reimbursement_out",
          amount: 10_000,
          account_id: account.id,
          exclude_from_stats: true,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await postTx({
          transaction_date: "2027-01-12",
          type: "expense",
          amount: 10_000,
          payment_method_id: transferMethodId,
          account_id: account.id,
          to_account_id: otherAccount.id,
          exclude_from_stats: true,
        })
      ).status,
    ).toBe(400);

    // 5) 일반 체크카드 결제(50,000) 후 모임카드로 변경하면 개인계좌 잔액 450,000 -> 500,000 복원
    const personalTx = (await (
      await postTx({
        transaction_date: "2027-01-14",
        type: "expense",
        amount: 50_000,
        category_id: foodId,
        payment_method_id: cardMethodId,
        card_id: personalCard.id,
      })
    ).json()) as { id: number };
    refreshedAcc = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(new Decimal(refreshedAcc.cash_balance.toString()).toFixed()).toBe("450000");

    const switchedToGroup = await patchTx(personalTx.id, { card_id: groupCard.id });
    expect(switchedToGroup.status).toBe(200);
    const switchedToGroupBody = (await switchedToGroup.json()) as {
      exclude_from_stats: boolean;
      account_id: number | null;
    };
    expect(switchedToGroupBody.exclude_from_stats).toBe(true);
    expect(switchedToGroupBody.account_id).toBeNull();
    refreshedAcc = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(new Decimal(refreshedAcc.cash_balance.toString()).toFixed()).toBe("500000");

    // 6) 이미 정산 입금이 연결된 일반 지출은 exclude_from_stats=true로 전환 불가(409)
    const settleParent = (await (
      await postTx({
        transaction_date: "2027-01-15",
        type: "expense",
        amount: 40_000,
        category_id: foodId,
        payment_method_id: cardMethodId,
        card_id: personalCard.id,
      })
    ).json()) as { id: number };
    const settleChildRes = await postTx({
      transaction_date: "2027-01-15",
      type: "reimbursement_in",
      amount: 20_000,
      account_id: account.id,
      linked_transaction_id: settleParent.id,
    });
    expect(settleChildRes.status).toBe(201);

    const conflictExclude = await patchTx(settleParent.id, { exclude_from_stats: true });
    expect(conflictExclude.status).toBe(409);

    // 모임카드 거래 삭제 시 잔액 무변동 (500,000 - 40,000 + 20,000 = 480,000 유지)
    expect((await delTx(groupTx.id)).status).toBe(204);
    refreshedAcc = await prisma.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(new Decimal(refreshedAcc.cash_balance.toString()).toFixed()).toBe("480000");
  });

  it("지출·예산·대시보드·비상금 평균에서는 모임카드를 제외하고, 연말정산·홈택스 대사에는 전액 포함한다", async () => {
    await runTaxCardSeed();

    const now = new Date();
    const year = 2027;
    const month = 1;
    const txDate = "2027-01-15";

    const account = await createCheckingAccount("급여통장", 5_000_000);
    const incomeCatId = await getCategoryId("급여");
    const foodParentId = await getCategoryId("식비");
    const diningId = await getCategoryId("외식", "식비");
    const groceryId = await getCategoryId("장보기", "식비");
    const maintenanceId = await getCategoryId("관리비", "주거");
    const cardMethodId = await getPaymentMethodId("카드");
    const transferMethodId = await getPaymentMethodId("계좌이체");

    const personalCard = (await (
      await postCard({
        name: "개인체크",
        card_type: "debit",
        linked_account_id: account.id,
      })
    ).json()) as { id: number };
    const groupCard = (await (
      await postCard({
        name: "토스 모임카드",
        card_type: "debit",
        is_group_card: true,
        institution: "토스뱅크",
      })
    ).json()) as { id: number };

    // 식비 월 예산 300,000원 설정
    const budgetRes = await upsertBudget(
      new NextRequest("http://localhost:4000/api/v1/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category_id: foodParentId, year, month, amount: 300_000 }),
      }),
    );
    expect(budgetRes.status).toBe(200);

    // 1) 수입 3,000,000원
    expect(
      (
        await postTx({
          transaction_date: txDate,
          type: "income",
          amount: 3_000_000,
          category_id: incomeCatId,
          account_id: account.id,
        })
      ).status,
    ).toBe(201);

    // 2) 내 회비 이체 200,000원 (일반 지출, 계좌이체 → 지출 포함, 공제 미분류/제외)
    expect(
      (
        await postTx({
          transaction_date: txDate,
          type: "expense",
          amount: 200_000,
          category_id: diningId,
          payment_method_id: transferMethodId,
          account_id: account.id,
          merchant: "모임통장 회비",
        })
      ).status,
    ).toBe(201);

    // 3) 개인 체크카드 식비 50,000원 (지출 포함 + 체크카드 공제)
    expect(
      (
        await postTx({
          transaction_date: txDate,
          type: "expense",
          amount: 50_000,
          category_id: diningId,
          payment_method_id: cardMethodId,
          card_id: personalCard.id,
          merchant: "개인식당",
        })
      ).status,
    ).toBe(201);

    // 4) 모임 체크카드 식비 80,000원 (지출 제외 + 체크카드 공제 30%)
    expect(
      (
        await postTx({
          transaction_date: txDate,
          type: "expense",
          amount: 80_000,
          category_id: diningId,
          payment_method_id: cardMethodId,
          card_id: groupCard.id,
          merchant: "모임저녁",
        })
      ).status,
    ).toBe(201);

    // 5) 모임 체크카드 장보기 30,000원 + #전통시장 태그 (지출 제외 + 전통시장 공제 40%)
    expect(
      (
        await postTx({
          transaction_date: txDate,
          type: "expense",
          amount: 30_000,
          category_id: groceryId,
          payment_method_id: cardMethodId,
          card_id: groupCard.id,
          merchant: "재래시장",
          tag_names: ["전통시장"],
        })
      ).status,
    ).toBe(201);

    // 6) 모임 체크카드 관리비 40,000원 (지출 제외 + 카테고리 EXCLUDED → 공제에서도 제외)
    expect(
      (
        await postTx({
          transaction_date: txDate,
          type: "expense",
          amount: 40_000,
          category_id: maintenanceId,
          payment_method_id: cardMethodId,
          card_id: groupCard.id,
          merchant: "공용관리비",
        })
      ).status,
    ).toBe(201);

    // --- 가계부 요약(gross/net) 검증: 지출은 200,000 + 50,000 = 250,000원만 잡혀야 함 ---
    const summaryRes = await getLedgerSummary(
      new NextRequest(
        `http://localhost:4000/api/v1/ledger-transactions/summary?year=${year}&month=${month}&basis=net`,
      ),
    );
    expect(summaryRes.status).toBe(200);
    const summary = (await summaryRes.json()) as {
      total_expense: string;
      net_expense: string;
      by_category: Array<{ category_name: string; amount: string }>;
      by_category_net: Array<{ category_name: string; amount: string }>;
      by_card: Array<{ card_id: number; amount: string }>;
    };
    expect(summary.total_expense).toBe("250000");
    expect(summary.net_expense).toBe("250000");
    expect(summary.by_category.find((c) => c.category_name === "식비")?.amount).toBe("250000");
    expect(summary.by_category.find((c) => c.category_name === "주거")?.amount).toBe("0");
    expect(summary.by_category_net.find((c) => c.category_name === "식비")?.amount).toBe("250000");
    expect(summary.by_card).toHaveLength(1);
    expect(summary.by_card[0]?.card_id).toBe(personalCard.id);
    expect(summary.by_card[0]?.amount).toBe("50000");

    // --- 월 예산(gross & net) 검증: 모임카드 110,000원 제외 → 250,000원 (예산 300,000원 미초과) ---
    for (const basis of ["gross", "net"] as const) {
      const bRes = await listBudgets(
        new NextRequest(
          `http://localhost:4000/api/v1/budgets?year=${year}&month=${month}&basis=${basis}`,
        ),
      );
      expect(bRes.status).toBe(200);
      const bBody = (await bRes.json()) as {
        items: Array<{ category_name: string; spent: string; is_overrun: boolean }>;
      };
      const foodBudget = bBody.items.find((item) => item.category_name === "식비");
      expect(foodBudget?.spent).toBe("250000");
      expect(foodBudget?.is_overrun).toBe(false);
    }

    // --- 비상금 평균 지출 산정 함수 검증 ---
    const recentSum = await sumExpensesForRecentMonths(
      prisma,
      1,
      new Date(Date.UTC(2027, 0, 20)),
    );
    expect(recentSum.toFixed()).toBe("250000");

    // --- 현재 월이 2027-01인 경우 대시보드 overview / cashflow-trend도 직접 검증 ---
    if (now.getFullYear() === year && now.getMonth() + 1 === month) {
      const overviewRes = await getDashboardOverview();
      expect(overviewRes.status).toBe(200);
      const overview = (await overviewRes.json()) as {
        cashflow: { total_expense: string };
      };
      expect(overview.cashflow.total_expense).toBe("250000");

      const trendRes = await getCashflowTrend(
        new NextRequest("http://localhost:4000/api/v1/dashboard/cashflow-trend?months=1"),
      );
      expect(trendRes.status).toBe(200);
      const trend = (await trendRes.json()) as {
        data: Array<{ year: number; month: number; expense: string }>;
      };
      expect(trend.data[0]?.expense).toBe("250000");
    }

    // --- 연말정산 카드 트래커 검증: 개인 50,000 + 모임 외식 80,000 + 모임 전통시장 30,000 = 160,000원 ---
    const taxRes = await getTaxCardTracker(
      new NextRequest(`http://localhost:4000/api/v1/tax/card-tracker?year=${year}`),
    );
    expect(taxRes.status).toBe(200);
    const taxBody = (await taxRes.json()) as {
      eligible_total: string;
      excluded_stats_eligible_total: string;
      excluded_stats_eligible_count: number;
      by_code: Array<{ code: string; amount: string }>;
    };
    expect(taxBody.eligible_total).toBe("160000");
    expect(taxBody.excluded_stats_eligible_total).toBe("110000");
    expect(taxBody.excluded_stats_eligible_count).toBe(2);
    expect(taxBody.by_code.find((r) => r.code === "DEBIT_CASH")?.amount).toBe("130000");
    expect(taxBody.by_code.find((r) => r.code === "MARKET")?.amount).toBe("30000");

    // --- 홈택스 대사 검증: 모임카드 포함 금액이 홈택스 자료와 정확히 일치 ---
    const tracker = await getTaxCardTrackerService(prisma, year);
    const reconciled = compareTaxCardWithHometax(tracker, {
      fileName: "hometax_2027.csv",
      format: "csv",
      parsedRowCount: 2,
      skippedRowCount: 0,
      totalsByCode: {
        CREDIT: new Decimal(0),
        DEBIT_CASH: new Decimal(130_000),
        BOOK_PERF: new Decimal(0),
        MARKET: new Decimal(30_000),
      },
      totalAmount: new Decimal(160_000),
      warnings: [],
    });
    expect(reconciled.overall_within_tolerance).toBe(true);
    expect(reconciled.total.status).toBe("matched");
  });
});
