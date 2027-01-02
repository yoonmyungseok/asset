/**
 * @vitest-environment node
 */
import { format } from "date-fns";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ACCOUNT_TYPE_SEEDS } from "@/lib/constants/account-types";
import { prisma } from "@/lib/db";
import { apiClient } from "../helpers/api-client";
import {
  getAccountTypeId,
  getCategoryId,
  getPaymentMethodId,
} from "../helpers/seed-ids";

const today = format(new Date(), "yyyy-MM-dd");
const todayDate = new Date();
const year = todayDate.getFullYear();
const month = todayDate.getMonth() + 1;

describe("API integration", () => {
  afterEach(() => vi.useRealTimers());
  it("test_health", async () => {
    const r = await apiClient.get("/api/v1/health");
    expect(r.status).toBe(200);
    const data = await r.json<{ status: string }>();
    expect(data.status).toBe("ok");
  });

  it("test_initialize_idempotent", async () => {
    const r = await apiClient.post("/api/v1/setup/initialize");
    expect(r.status).toBe(201);
    const data = await r.json<{ account_types: number }>();
    expect(data.account_types).toBe(0);
  });

  it("빈 DB에 초기화 요청이 겹쳐도 기본 데이터를 한 번만 생성한다", async () => {
    // 테스트 설정에서 채운 기본값을 비워 첫 실행을 재현한다.
    const expected = {
      account_types: ACCOUNT_TYPE_SEEDS.length,
      payment_methods: await prisma.paymentMethod.count(),
      categories: await prisma.category.count(),
    };
    await prisma.category.deleteMany({ where: { parent_id: { not: null } } });
    await prisma.category.deleteMany();
    await prisma.paymentMethod.deleteMany();
    await prisma.accountType.deleteMany();

    const responses = await Promise.all([
      apiClient.post("/api/v1/setup/initialize"),
      apiClient.post("/api/v1/setup/initialize"),
    ]);

    expect(responses.map(({ status }) => status)).toEqual([201, 201]);
    const results = await Promise.all(responses.map((r) => r.json<typeof expected>()));
    for (const key of ["account_types", "payment_methods", "categories"] as const) {
      expect(results.map((result) => result[key]).sort((a, b) => a - b)).toEqual([0, expected[key]]);
    }
    expect(await prisma.accountType.count()).toBe(expected.account_types);
    expect(await prisma.paymentMethod.count()).toBe(expected.payment_methods);
    expect(await prisma.category.count()).toBe(expected.categories);
  });

  it("test_institutions", async () => {
    const r = await apiClient.get("/api/v1/institutions");
    expect(r.status).toBe(200);
    const groups = await r.json<Array<{ category: string; label: string; institutions: string[] }>>();
    expect(groups.length).toBeGreaterThanOrEqual(3);
    expect(groups[0].category).toBeTruthy();
    expect(groups[0].label).toBeTruthy();
    expect(groups[0].institutions).toContain("KB국민은행");
  });

  it("test_account_crud", async () => {
    const depositTypeId = await getAccountTypeId("DEPOSIT");

    const create = await apiClient.post("/api/v1/accounts", {
      json: {
        account_type_id: depositTypeId,
        name: "테스트 입출금",
        institution: "국민",
        cash_balance: 1000000,
      },
    });
    expect(create.status).toBe(201);
    const { id: accountId } = await create.json<{ id: number }>();

    const get = await apiClient.get(`/api/v1/accounts/${accountId}`);
    expect(get.status).toBe(200);
    const account = await get.json<{ name: string }>();
    expect(account.name).toBe("테스트 입출금");

    const patch = await apiClient.patch(`/api/v1/accounts/${accountId}`, {
      json: { cash_balance: 2000000 },
    });
    expect(patch.status).toBe(200);
    const updated = await patch.json<{ cash_balance: string }>();
    expect(Number(updated.cash_balance)).toBe(2000000);
  });

  it("test_ledger_transaction_and_summary", async () => {
    const depositTypeId = await getAccountTypeId("DEPOSIT");
    const expenseCategoryId = await getCategoryId("외식", "식비");
    const incomeCategoryId = await getCategoryId("본봉", "급여");
    const cashPaymentId = await getPaymentMethodId("현금");

    const accountRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: depositTypeId, name: "급여 계좌", cash_balance: 0 },
    });
    const { id: accountId } = await accountRes.json<{ id: number }>();

    await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "expense",
        amount: 15000,
        category_id: expenseCategoryId,
        payment_method_id: cashPaymentId,
        merchant: "스타벅스",
      },
    });
    await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "income",
        amount: 3500000,
        category_id: incomeCategoryId,
        account_id: accountId,
      },
    });

    const summary = await apiClient.get(
      `/api/v1/ledger-transactions/summary?year=${year}&month=${month}&group_by=category`,
    );
    expect(summary.status).toBe(200);
    const data = await summary.json<{
      total_income: string;
      total_expense: string;
      comparison: { expense_change_rate: string };
    }>();
    expect(Number(data.total_income)).toBeGreaterThanOrEqual(3500000);
    expect(Number(data.total_expense)).toBeGreaterThanOrEqual(15000);

    const overviewRes = await apiClient.get("/api/v1/dashboard/overview");
    expect(overviewRes.status).toBe(200);
    const perfRes = await apiClient.get("/api/v1/dashboard/account-performance");
    expect(perfRes.status).toBe(200);
    const performance = await perfRes.json<
      Array<{
        account_id: number;
        name: string;
        cost_basis: string;
        market_value: string;
        profit_loss: string;
        profit_loss_rate: string;
      }>
    >();
    expect(Array.isArray(performance)).toBe(true);

    const overview = await overviewRes.json<{
      cashflow_comparison: { expense_change_rate: string } | null;
      net_worth_delta: unknown;
    }>();
    expect(overview.cashflow_comparison).toBeTruthy();
    expect(overview.cashflow_comparison!.expense_change_rate).toBe(
      data.comparison.expense_change_rate,
    );
    expect(overview.net_worth_delta).toBeNull();
  });

  it("test_dashboard_insights", async () => {
    const checkingTypeId = await getAccountTypeId("CHECKING");
    const depositTypeId = await getAccountTypeId("DEPOSIT");
    const expenseCategoryId = await getCategoryId("외식", "식비");
    const incomeCategoryId = await getCategoryId("본봉", "급여");
    const cashPaymentId = await getPaymentMethodId("현금");

    const checkingRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: checkingTypeId, name: "비상 통장", cash_balance: 300000 },
    });
    expect(checkingRes.status).toBe(201);

    const depositRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: depositTypeId, name: "예금 적립", cash_balance: 500000 },
    });
    const { id: depositAccountId } = await depositRes.json<{ id: number }>();

    await apiClient.post("/api/v1/liabilities", {
      json: { type: "loan", name: "인사이트 테스트 대출", current_balance: 450000 },
    });

    const incomeRes = await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "income",
        amount: 1000000,
        category_id: incomeCategoryId,
        account_id: depositAccountId,
      },
    });
    expect(incomeRes.status).toBe(201);

    const expenseRes = await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "expense",
        amount: 600000,
        category_id: expenseCategoryId,
        payment_method_id: cashPaymentId,
      },
    });
    expect(expenseRes.status).toBe(201);

    const overview = await (
      await apiClient.get("/api/v1/dashboard/overview")
    ).json<{
      insights: {
        savings_rate: string | null;
        emergency_months: string | null;
        debt_ratio: string | null;
      };
    }>();

    expect(overview.insights.savings_rate).toBe("40");
    expect(overview.insights.emergency_months).toBe("3");
    expect(overview.insights.debt_ratio).toBe("25");
  });

  it("test_dashboard_insights_emergency_months_when_no_expense", async () => {
    const checkingTypeId = await getAccountTypeId("CHECKING");

    await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: checkingTypeId, name: "유동성 통장", cash_balance: 100000 },
    });

    const overview = await (
      await apiClient.get("/api/v1/dashboard/overview")
    ).json<{ insights: { emergency_months: string | null; savings_rate: string | null } }>();

    expect(overview.insights.emergency_months).toBeNull();
    expect(overview.insights.savings_rate).toBeNull();
  });

  it("test_reimbursement_transactions", async () => {
    const depositTypeId = await getAccountTypeId("DEPOSIT");

    const accountRes = await apiClient.post("/api/v1/accounts", {
      json: {
        account_type_id: depositTypeId,
        name: "회사비용 계좌",
        cash_balance: 100000,
      },
    });
    const { id: accountId } = await accountRes.json<{ id: number }>();

    const outRes = await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "reimbursement_out",
        amount: 50000,
        account_id: accountId,
        merchant: "팀 회의비",
      },
    });
    expect(outRes.status).toBe(201);
    const outTx = await outRes.json<{ type: string }>();
    expect(outTx.type).toBe("reimbursement_out");

    let account = await (await apiClient.get(`/api/v1/accounts/${accountId}`)).json<{
      cash_balance: string;
    }>();
    expect(Number(account.cash_balance)).toBe(50000);

    const inRes = await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "reimbursement_in",
        amount: 50000,
        account_id: accountId,
        merchant: "팀 회의비 환급",
      },
    });
    expect(inRes.status).toBe(201);

    account = await (await apiClient.get(`/api/v1/accounts/${accountId}`)).json<{
      cash_balance: string;
    }>();
    expect(Number(account.cash_balance)).toBe(100000);

    const summary = await (
      await apiClient.get(
        `/api/v1/ledger-transactions/summary?year=${year}&month=${month}&group_by=category`,
      )
    ).json<{
      total_income: string;
      total_expense: string;
      reimbursement_out_total: string;
      reimbursement_in_total: string;
      net_expense: string;
    }>();
    expect(Number(summary.total_income)).toBe(0);
    expect(Number(summary.total_expense)).toBe(0);
    expect(Number(summary.reimbursement_out_total)).toBe(50000);
    expect(Number(summary.reimbursement_in_total)).toBe(50000);
    expect(Number(summary.net_expense)).toBe(0);
  });

  it("test_summary_net_expense_handles_mixed_reimbursement", async () => {
    const checkingTypeId = await getAccountTypeId("CHECKING");
    const expenseCategoryId = await getCategoryId("외식", "식비");
    const cardPaymentId = await getPaymentMethodId("카드");

    const accountRes = await apiClient.post("/api/v1/accounts", {
      json: {
        account_type_id: checkingTypeId,
        name: "정산 혼재 계좌",
        cash_balance: 200000,
      },
    });
    const { id: accountId } = await accountRes.json<{ id: number }>();

    const cardRes = await apiClient.post("/api/v1/cards", {
      json: {
        name: "정산 테스트 신용카드",
        card_type: "credit",
        settlement_account_id: accountId,
      },
    });
    expect(cardRes.status).toBe(201);
    const { id: cardId } = await cardRes.json<{ id: number }>();

    // 패턴 B: 카드 결제 100,000원
    const expenseRes = await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "expense",
        amount: 100000,
        category_id: expenseCategoryId,
        payment_method_id: cardPaymentId,
        card_id: cardId,
        merchant: "더치페이 저녁식사",
      },
    });
    expect(expenseRes.status).toBe(201);

    // 패턴 A: 왕복 대납 출금 50,000원 + 정산 입금(왕복 50,000 + 더치페이 30,000 = 80,000원)
    const outRes = await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "reimbursement_out",
        amount: 50000,
        account_id: accountId,
        merchant: "팀 회의비 대납",
      },
    });
    expect(outRes.status).toBe(201);

    const inRes = await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "reimbursement_in",
        amount: 80000,
        account_id: accountId,
        merchant: "회의비+더치페이 정산",
      },
    });
    expect(inRes.status).toBe(201);

    const summary = await (
      await apiClient.get(
        `/api/v1/ledger-transactions/summary?year=${year}&month=${month}&group_by=category`,
      )
    ).json<{
      total_income: string;
      total_expense: string;
      reimbursement_out_total: string;
      reimbursement_in_total: string;
      net_expense: string;
      by_card: { card_id: number; amount: string }[];
    }>();

    expect(Number(summary.total_income)).toBe(0);
    // total_expense와 by_card는 결제 총액 기준 유지
    expect(Number(summary.total_expense)).toBe(100000);
    expect(summary.by_card.find((row) => row.card_id === cardId)?.amount).toBe("100000");
    // 반환예정 50,000원을 먼저 상계한 잔여 30,000원만 실소비에서 차감
    expect(Number(summary.reimbursement_out_total)).toBe(50000);
    expect(Number(summary.reimbursement_in_total)).toBe(80000);
    expect(Number(summary.net_expense)).toBe(70000);
  });

  it("test_summary_surplus_allocation_priorities", async () => {
    const checkingTypeId = await getAccountTypeId("CHECKING");
    const isaTypeId = await getAccountTypeId("ISA");
    const irpTypeId = await getAccountTypeId("IRP");
    const incomeCategoryId = await getCategoryId("본봉", "급여");
    const expenseCategoryId = await getCategoryId("외식", "식비");
    const cashPaymentId = await getPaymentMethodId("현금");

    // 1. 비상금(입출금 계좌): 100,000원 (수입 1,000,000 + 반환입금 100,000 입금 후 잔액 1,200,000원)
    const cashAccountRes = await apiClient.post("/api/v1/accounts", {
      json: {
        account_type_id: checkingTypeId,
        name: "비상금 입출금",
        cash_balance: 100000,
      },
    });
    expect(cashAccountRes.status).toBe(201);
    const { id: cashAccountId } = await cashAccountRes.json<{ id: number }>();

    // 2. IRP·ISA 계좌 + 당해 연도 납입 한도 등록
    const irpRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: irpTypeId, name: "테스트 IRP", cash_balance: 0 },
    });
    expect(irpRes.status).toBe(201);
    const { id: irpId } = await irpRes.json<{ id: number }>();

    const isaRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: isaTypeId, name: "테스트 ISA", cash_balance: 0 },
    });
    expect(isaRes.status).toBe(201);
    const { id: isaId } = await isaRes.json<{ id: number }>();

    await apiClient.put("/api/v1/account-limits", {
      json: {
        account_id: irpId,
        year,
        contribution_limit: 200000,
      },
    });
    await apiClient.put("/api/v1/account-limits", {
      json: {
        account_id: isaId,
        year,
        contribution_limit: 200000,
      },
    });

    // 3. 활성 부채: 고금리(연 9%, 150,000원) + 저금리(연 4%, 500,000원)
    const highDebtRes = await apiClient.post("/api/v1/liabilities", {
      json: {
        type: "loan",
        name: "고금리 대출",
        original_amount: 150000,
        current_balance: 150000,
        interest_rate: 9,
      },
    });
    expect(highDebtRes.status).toBe(201);

    const lowDebtRes = await apiClient.post("/api/v1/liabilities", {
      json: {
        type: "loan",
        name: "저금리 대출",
        original_amount: 500000,
        current_balance: 500000,
        interest_rate: 4,
      },
    });
    expect(lowDebtRes.status).toBe(201);

    // 4. 수입 1,000,000원 + 지출 600,000원(현금) + 반환입금 100,000원 → 실소비 500,000원, 잉여금 500,000원
    //    최근 6개월 지출 합계 600,000원 → 월평균 100,000원 → 비상금 목표 600,000원 (충족)
    await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "income",
        amount: 1000000,
        category_id: incomeCategoryId,
        account_id: cashAccountId,
      },
    });
    await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "expense",
        amount: 600000,
        category_id: expenseCategoryId,
        payment_method_id: cashPaymentId,
      },
    });
    await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "reimbursement_in",
        amount: 100000,
        account_id: cashAccountId,
      },
    });

    const summary = await (
      await apiClient.get(
        `/api/v1/ledger-transactions/summary?year=${year}&month=${month}&group_by=category`,
      )
    ).json<{
      net_expense: string;
      surplus_allocation: {
        surplus: string;
        emergency_fund: string;
        avg_monthly_expense: string;
        emergency: { target: string; shortfall: string; allocated: string; skipped_reason: string | null };
        debts: {
          allocated: string;
          items: { key: string; allocated: string; skipped_reason: string | null }[];
        };
        pension: { remaining: string | null; allocated: string; skipped_reason: string | null };
        isa: { remaining: string | null; allocated: string; skipped_reason: string | null };
        general: { allocated: string };
      };
    }>();

    expect(Number(summary.net_expense)).toBe(500000);
    const alloc = summary.surplus_allocation;
    expect(Number(alloc.surplus)).toBe(500000);
    expect(Number(alloc.emergency.target)).toBe(600000);
    expect(Number(alloc.emergency.allocated)).toBe(0);
    expect(alloc.emergency.skipped_reason).toBe("NO_SHORTFALL");

    // 고금리(150,000) 전액 상환 → 잔여 350,000 → 연금 잔여(200,000) → 잔여 150,000 → ISA(150,000) → 일반 투자 0
    expect(Number(alloc.debts.allocated)).toBe(150000);
    expect(alloc.debts.items.find((d) => d.key === "고금리 대출")?.allocated).toBe("150000");
    expect(alloc.debts.items.find((d) => d.key === "저금리 대출")?.skipped_reason).toBe(
      "BELOW_THRESHOLD",
    );
    expect(Number(alloc.pension.remaining)).toBe(200000);
    expect(Number(alloc.pension.allocated)).toBe(200000);
    expect(Number(alloc.isa.remaining)).toBe(200000);
    expect(Number(alloc.isa.allocated)).toBe(150000);
    expect(Number(alloc.general.allocated)).toBe(0);
  });

  it("test_checking_account_investment_tx_policy", async () => {
    const checkingTypeId = await getAccountTypeId("CHECKING");

    const accountRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: checkingTypeId, name: "입출금 테스트", cash_balance: 1000000 },
    });
    expect(accountRes.status).toBe(201);
    const { id: accountId } = await accountRes.json<{ id: number }>();

    const buyRes = await apiClient.post("/api/v1/investment-transactions", {
      json: {
        account_id: accountId,
        type: "buy",
        transaction_date: today,
        symbol: "005930.KS",
        name: "삼성전자",
        quantity: 1,
        price: 70000,
        amount: 70000,
        fee: 0,
      },
    });
    expect(buyRes.status).toBe(400);
    const buyBody = await buyRes.json<{ detail?: string; message?: string }>();
    const buyMessage = buyBody.detail ?? buyBody.message ?? "";
    expect(buyMessage).toContain("매수·매도");

    const depositRes = await apiClient.post("/api/v1/investment-transactions", {
      json: {
        account_id: accountId,
        type: "deposit",
        transaction_date: today,
        amount: 250000,
      },
    });
    expect(depositRes.status).toBe(201);

    const withdrawRes = await apiClient.post("/api/v1/investment-transactions", {
      json: {
        account_id: accountId,
        type: "withdraw",
        transaction_date: today,
        amount: 100000,
      },
    });
    expect(withdrawRes.status).toBe(201);

    const account = await (await apiClient.get(`/api/v1/accounts/${accountId}`)).json<{
      cash_balance: string;
    }>();
    expect(Number(account.cash_balance)).toBe(1150000);
  });

  it("test_deposit_category_interest_without_holdings", async () => {
    const depositTypeId = await getAccountTypeId("DEPOSIT");

    const accountRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: depositTypeId, name: "예금 이자 테스트", cash_balance: 5000000 },
    });
    expect(accountRes.status).toBe(201);
    const { id: accountId } = await accountRes.json<{ id: number }>();

    const interestRes = await apiClient.post("/api/v1/investment-transactions", {
      json: {
        account_id: accountId,
        type: "interest",
        transaction_date: today,
        amount: 125000,
        memo: "만기 이자",
      },
    });
    expect(interestRes.status).toBe(201);

    const account = await (await apiClient.get(`/api/v1/accounts/${accountId}`)).json<{
      cash_balance: string;
    }>();
    expect(Number(account.cash_balance)).toBe(5125000);
  });

  it("test_brokerage_buy_regression", async () => {
    const brokerageTypeId = await getAccountTypeId("BROKERAGE");

    const accountRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: brokerageTypeId, name: "증권 회귀 테스트", cash_balance: 1000000 },
    });
    expect(accountRes.status).toBe(201);
    const { id: accountId } = await accountRes.json<{ id: number }>();

    const buyRes = await apiClient.post("/api/v1/investment-transactions", {
      json: {
        account_id: accountId,
        type: "buy",
        transaction_date: today,
        symbol: "005930.KS",
        name: "삼성전자",
        quantity: 2,
        price: 70000,
        amount: 140000,
        fee: 500,
      },
    });
    expect(buyRes.status).toBe(201);

    const account = await (await apiClient.get(`/api/v1/accounts/${accountId}`)).json<{
      cash_balance: string;
    }>();
    expect(Number(account.cash_balance)).toBe(859500);
  });

  it("같은 계좌의 동일 종목을 추가하면 수량과 매입금액을 합산한다", async () => {
    const typeId = await getAccountTypeId("ISA");
    const account = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: typeId, name: "합산 계좌", cash_balance: 0 },
    });
    const { id: accountId } = await account.json<{ id: number }>();
    const add = (quantity: number, avg_cost_price: number, book_cost?: number) =>
      apiClient.post("/api/v1/holdings", {
        json: { account_id: accountId, symbol: "TEST-MERGE", name: "합산 종목", quantity, avg_cost_price, book_cost },
      });

    // 기존 장부금액이 없어도 기존 매입금액을 계산하여 보존한다.
    const first = await add(10, 100);
    const second = await add(5, 160, 810);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect((await first.json<{ id: number }>()).id).toBe((await second.json<{ id: number }>()).id);
    const holdings = await (await apiClient.get(`/api/v1/holdings?account_id=${accountId}`)).json<
      Array<{ quantity: string; avg_cost_price: string; cost_basis: string }>
    >();
    expect(holdings).toHaveLength(1);
    expect(Number(holdings[0].quantity)).toBe(15);
    expect(Number(holdings[0].avg_cost_price)).toBe(120);
    expect(Number(holdings[0].cost_basis)).toBe(1810);
  });

  it("test_investment_holding_and_transaction", async () => {
    const isaTypeId = await getAccountTypeId("ISA");

    const accountRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: isaTypeId, name: "테스트 ISA", cash_balance: 5000000 },
    });
    const { id: accountId } = await accountRes.json<{ id: number }>();

    const holdingRes = await apiClient.post("/api/v1/holdings", {
      json: {
        account_id: accountId,
        symbol: "005930.KS",
        name: "삼성전자",
        quantity: 10,
        avg_cost_price: 70000,
      },
    });
    expect(holdingRes.status).toBe(201);

    const txRes = await apiClient.post("/api/v1/investment-transactions", {
      json: {
        account_id: accountId,
        type: "buy",
        transaction_date: today,
        symbol: "000660.KS",
        name: "SK하이닉스",
        quantity: 5,
        price: 120000,
        amount: 600000,
        fee: 1000,
      },
    });
    expect(txRes.status).toBe(201);

    const holdingsRes = await apiClient.get(`/api/v1/holdings?account_id=${accountId}`);
    expect(holdingsRes.status).toBe(200);
    const holdings = await holdingsRes.json<unknown[]>();
    expect(holdings.length).toBeGreaterThanOrEqual(2);
  });

  it("test_dividend_increases_cash_only", async () => {
    const isaTypeId = await getAccountTypeId("ISA");

    const accountRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: isaTypeId, name: "배당 테스트 ISA", cash_balance: 100000 },
    });
    const { id: accountId } = await accountRes.json<{ id: number }>();

    const holdingRes = await apiClient.post("/api/v1/holdings", {
      json: {
        account_id: accountId,
        symbol: "379780.KS",
        name: "RISE 미국S&P500",
        quantity: 68,
        avg_cost_price: 22900,
      },
    });
    const { id: holdingId } = await holdingRes.json<{ id: number }>();

    const before = await (
      await apiClient.get(`/api/v1/holdings?account_id=${accountId}`)
    ).json<
      Array<{
        id: number;
        quantity: string;
        avg_cost_price: string;
        current_price: string | null;
        market_value: string;
      }>
    >();
    const holdingBefore = before.find((item) => item.id === holdingId)!;

    const dividendRes = await apiClient.post("/api/v1/investment-transactions", {
      json: {
        account_id: accountId,
        type: "dividend",
        transaction_date: today,
        amount: 8085,
        memo: "분기 배당",
      },
    });
    expect(dividendRes.status).toBe(201);
    const dividendTx = await dividendRes.json<{ id: number; holding_id: number | null }>();
    expect(dividendTx.holding_id).toBeNull();

    let account = await (await apiClient.get(`/api/v1/accounts/${accountId}`)).json<{
      cash_balance: string;
    }>();
    expect(Number(account.cash_balance)).toBe(108085);

    const after = await (
      await apiClient.get(`/api/v1/holdings?account_id=${accountId}`)
    ).json<
      Array<{
        id: number;
        quantity: string;
        avg_cost_price: string;
        current_price: string | null;
        market_value: string;
      }>
    >();
    const holdingAfter = after.find((item) => item.id === holdingId)!;
    expect(holdingAfter.quantity).toBe(holdingBefore.quantity);
    expect(holdingAfter.avg_cost_price).toBe(holdingBefore.avg_cost_price);
    expect(holdingAfter.current_price).toBe(holdingBefore.current_price);
    expect(holdingAfter.market_value).toBe(holdingBefore.market_value);

    await apiClient.delete(`/api/v1/investment-transactions/${dividendTx.id}`);
    account = await (await apiClient.get(`/api/v1/accounts/${accountId}`)).json<{
      cash_balance: string;
    }>();
    expect(Number(account.cash_balance)).toBe(100000);
  });

  it("test_deposit_holding_in_pension_account", async () => {
    const dcTypeId = await getAccountTypeId("DC_PENSION");

    const accountRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: dcTypeId, name: "회사 DC", cash_balance: 20000000 },
    });
    const { id: accountId } = await accountRes.json<{ id: number }>();

    const holdingRes = await apiClient.post("/api/v1/holdings", {
      json: {
        account_id: accountId,
        asset_class: "deposit",
        name: "퇴직연금 예금 (3.5%)",
        quantity: 10000000,
        interest_rate: 3.5,
        maturity_date: "2027-12-31",
      },
    });
    expect(holdingRes.status).toBe(201);
    const holding = await holdingRes.json<{
      asset_class: string;
      interest_rate: string;
      maturity_date: string;
      market_value: string;
      current_price: string;
    }>();
    expect(holding.asset_class).toBe("deposit");
    expect(Number(holding.interest_rate)).toBe(3.5);
    expect(holding.maturity_date).toBe("2027-12-31");
    expect(Number(holding.market_value)).toBe(10000000);
    expect(Number(holding.current_price)).toBe(1);

    const buyRes = await apiClient.post("/api/v1/investment-transactions", {
      json: {
        account_id: accountId,
        type: "buy",
        transaction_date: today,
        asset_class: "deposit",
        name: "퇴직연금 예금 (3.5%)",
        amount: 2000000,
        fee: 0,
      },
    });
    expect(buyRes.status).toBe(201);

    let holdings = await (
      await apiClient.get(`/api/v1/holdings?account_id=${accountId}`)
    ).json<Array<{ quantity: string }>>();
    expect(holdings).toHaveLength(1);
    expect(Number(holdings[0].quantity)).toBe(12000000);

    let account = await (await apiClient.get(`/api/v1/accounts/${accountId}`)).json<{
      cash_balance: string;
      summary: { total_value: string };
    }>();
    expect(Number(account.cash_balance)).toBe(18000000);
    expect(Number(account.summary.total_value)).toBe(30000000);

    const interestRes = await apiClient.post("/api/v1/investment-transactions", {
      json: {
        account_id: accountId,
        type: "interest",
        transaction_date: today,
        holding_id: (
          await (
            await apiClient.get(`/api/v1/holdings?account_id=${accountId}`)
          ).json<Array<{ id: number }>>()
        )[0].id,
        amount: 50000,
        memo: "분기 이자",
      },
    });
    expect(interestRes.status).toBe(201);

    holdings = await (
      await apiClient.get(`/api/v1/holdings?account_id=${accountId}`)
    ).json<Array<{ quantity: string }>>();
    expect(Number(holdings[0].quantity)).toBe(12050000);
    account = await (await apiClient.get(`/api/v1/accounts/${accountId}`)).json<{
      cash_balance: string;
    }>();
    expect(Number(account.cash_balance)).toBe(18000000);
  });

  it("test_zero_quantity_holdings_are_hidden", async () => {
    const isaTypeId = await getAccountTypeId("ISA");

    const accountRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: isaTypeId, name: "매도 완료 ISA", cash_balance: 0 },
    });
    const { id: accountId } = await accountRes.json<{ id: number }>();

    const holdingRes = await apiClient.post("/api/v1/holdings", {
      json: {
        account_id: accountId,
        symbol: "329200.KS",
        name: "TIGER 리츠부동산인프라",
        quantity: 0,
        avg_cost_price: 0,
      },
    });
    expect(holdingRes.status).toBe(201);

    const holdings = await (
      await apiClient.get(`/api/v1/holdings?account_id=${accountId}`)
    ).json<unknown[]>();
    expect(holdings).toEqual([]);

    const account = await (await apiClient.get(`/api/v1/accounts/${accountId}`)).json<{
      summary: { holdings_count: number };
    }>();
    expect(account.summary.holdings_count).toBe(0);
  });

  it("test_liability_and_dashboard", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-01-01T15:00:01.000Z"));
    await apiClient.post("/api/v1/liabilities", {
      json: { type: "loan", name: "테스트 대출", current_balance: 100000000 },
    });

    const overviewRes = await apiClient.get("/api/v1/dashboard/overview");
    expect(overviewRes.status).toBe(200);
    const data = await overviewRes.json<{
      net_worth: { total_liabilities: string };
      cashflow: unknown;
      accounts_summary: unknown;
      net_worth_delta: {
        previous_date: string;
        change_amount: string;
        change_rate: string;
      } | null;
      cashflow_comparison: { expense_change_rate: string } | null;
    }>();
    expect(Number(data.net_worth.total_liabilities)).toBeGreaterThanOrEqual(100000000);
    expect(data.cashflow).toBeTruthy();
    expect(data.accounts_summary).toBeTruthy();
    expect(data.cashflow_comparison).toBeTruthy();

    await prisma.dailySnapshot.create({
      data: { snapshot_date: new Date("2027-01-01T00:00:00.000Z"), net_worth: -100000000 },
    });
    const currentSnapshot = await apiClient.post("/api/v1/snapshots/daily");
    expect(currentSnapshot.status).toBe(201);

    const overviewWithDelta = await (
      await apiClient.get("/api/v1/dashboard/overview")
    ).json<{ net_worth_delta: { change_amount: string; change_rate: string } | null }>();
    expect(overviewWithDelta.net_worth_delta).not.toBeNull();
    expect(overviewWithDelta.net_worth_delta!.change_amount).toBeTruthy();
    expect(overviewWithDelta.net_worth_delta!.change_rate).toBeTruthy();
  });

  it.each([
    ["KST 자정 직전", "2027-01-01T14:59:59.000Z", "2026-12-31", "2027-01-01"],
    ["KST 자정 직후", "2027-01-01T15:00:01.000Z", "2027-01-01", "2027-01-02"],
    ["UTC 자정 직전", "2027-01-01T23:59:59.000Z", "2027-01-01", "2027-01-02"],
    ["UTC 자정 직후", "2027-01-02T00:00:01.000Z", "2027-01-01", "2027-01-02"],
  ])("%s에 KST 일자로 저장하고 이전 일자의 스냅샷과 비교한다", async (_label, instant, previousDate, currentDate) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(instant));
    await prisma.dailySnapshot.create({
      data: { snapshot_date: new Date(`${previousDate}T00:00:00.000Z`), net_worth: 1000 },
    });
    const snapshot = await apiClient.post("/api/v1/snapshots/daily");
    expect(snapshot.status).toBe(201);
    expect(await snapshot.json()).toMatchObject({ snapshot_date: `${currentDate}T00:00:00.000Z` });

    const response = await apiClient.get("/api/v1/dashboard/overview");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      net_worth_delta: { previous_date: previousDate, change_amount: "-1000", change_rate: "-100" },
    });
  });

  it("test_account_limit", async () => {
    const isaTypeId = await getAccountTypeId("ISA");

    const accountRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: isaTypeId, name: "한도 ISA", cash_balance: 0 },
    });
    const { id: accountId } = await accountRes.json<{ id: number }>();

    const limitRes = await apiClient.put("/api/v1/account-limits", {
      json: {
        account_id: accountId,
        year,
        contribution_limit: 20000000,
      },
    });
    expect(limitRes.status).toBe(200);
    const limit = await limitRes.json<{ contribution_limit: string }>();
    expect(Number(limit.contribution_limit)).toBe(20000000);

    await apiClient.post("/api/v1/investment-transactions", {
      json: {
        account_id: accountId,
        type: "deposit",
        transaction_date: today,
        amount: 5000000,
      },
    });

    const limitsRes = await apiClient.get(`/api/v1/account-limits?account_id=${accountId}`);
    const limits = await limitsRes.json<Array<{ id: number; contributed_amount: string }>>();
    expect(Number(limits[0].contributed_amount)).toBeGreaterThanOrEqual(5000000);

    const limitId = limits[0].id;
    const deleteRes = await apiClient.delete(`/api/v1/account-limits/${limitId}`);
    expect(deleteRes.status).toBe(204);

    const emptyLimits = await (
      await apiClient.get(`/api/v1/account-limits?account_id=${accountId}`)
    ).json<unknown[]>();
    expect(emptyLimits).toEqual([]);
  });

  it("test_dashboard_limit_alert_threshold", async () => {
    const isaTypeId = await getAccountTypeId("ISA");

    const accountRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: isaTypeId, name: "한도 79% ISA", cash_balance: 0 },
    });
    const { id: accountId } = await accountRes.json<{ id: number }>();

    await apiClient.put("/api/v1/account-limits", {
      json: { account_id: accountId, year, contribution_limit: 10000000 },
    });
    await apiClient.post("/api/v1/investment-transactions", {
      json: {
        account_id: accountId,
        type: "deposit",
        transaction_date: today,
        amount: 7900000,
      },
    });

    const belowThreshold = await (
      await apiClient.get("/api/v1/dashboard/overview")
    ).json<{ limit_alerts: Array<{ account_name: string }> }>();
    expect(belowThreshold.limit_alerts.map((item) => item.account_name)).not.toContain(
      "한도 79% ISA",
    );

    await apiClient.post("/api/v1/investment-transactions", {
      json: {
        account_id: accountId,
        type: "deposit",
        transaction_date: today,
        amount: 100000,
      },
    });

    const atThreshold = await (
      await apiClient.get("/api/v1/dashboard/overview")
    ).json<{ limit_alerts: Array<{ account_name: string; usage_rate: string }> }>();
    const alert = atThreshold.limit_alerts.find((item) => item.account_name === "한도 79% ISA");
    expect(alert).toBeTruthy();
    expect(Number(alert!.usage_rate)).toBeGreaterThanOrEqual(80);
  });

  it("test_inactive_account_limit_hidden_from_dashboard", async () => {
    const isaTypeId = await getAccountTypeId("ISA");

    const accountRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: isaTypeId, name: "비활성 ISA", cash_balance: 0 },
    });
    const { id: accountId } = await accountRes.json<{ id: number }>();

    await apiClient.put("/api/v1/account-limits", {
      json: { account_id: accountId, year, contribution_limit: 20000000 },
    });
    await apiClient.post(`/api/v1/accounts/${accountId}/deactivate`);

    const overview = await (
      await apiClient.get("/api/v1/dashboard/overview")
    ).json<{ limit_alerts: Array<{ account_name: string }> }>();
    const names = overview.limit_alerts.map((item) => item.account_name);
    expect(names).not.toContain("비활성 ISA");
  });

  it("정기 항목 등록과 새로고침은 가계부 거래를 생성하지 않는다", async () => {
    const incomeCategoryId = await getCategoryId("본봉", "급여");
    const created = await apiClient.post("/api/v1/recurring-items", {
      json: { type: "income", amount: 3500000, category_id: incomeCategoryId, merchant: "급여", day_of_month: 25 },
    });
    expect(created.status).toBe(201);
    const { prisma } = await import("@/lib/db");
    const before = await prisma.ledgerTransaction.count();
    const refresh = await apiClient.post("/api/v1/dashboard/refresh");
    expect(refresh.status).toBe(200);
    expect((await refresh.json<{ recurring_generated: number }>()).recurring_generated).toBe(0);
    const generate = await apiClient.post("/api/v1/recurring-items/generate", { json: { year, month } });
    expect(generate.status).toBe(410);
    expect(await prisma.ledgerTransaction.count()).toBe(before);
    expect((await (await apiClient.get("/api/v1/recurring-items")).json<unknown[]>()).length).toBe(1);
  });

  it("test_snapshot_and_refresh", async () => {
    const snapshotRes = await apiClient.post("/api/v1/snapshots/daily");
    expect(snapshotRes.status).toBe(201);

    const refreshRes = await apiClient.post("/api/v1/dashboard/refresh");
    expect(refreshRes.status).toBe(200);
    const refreshData = await refreshRes.json<{ snapshot_saved: boolean }>();
    expect(refreshData.snapshot_saved).toBe(true);

    const trendRes = await apiClient.get("/api/v1/dashboard/net-worth-trend");
    expect(trendRes.status).toBe(200);
    const trend = await trendRes.json<{ data: unknown[] }>();
    expect(trend.data.length).toBeGreaterThanOrEqual(1);

    const allRangeRes = await apiClient.get(
      "/api/v1/dashboard/net-worth-trend?range=all",
    );
    expect(allRangeRes.status).toBe(200);
    const allRange = await allRangeRes.json<{ data: unknown[] }>();
    expect(allRange.data.length).toBeGreaterThanOrEqual(trend.data.length);
  });

  it("test_backup_download", async () => {
    const r = await apiClient.get("/api/v1/backup");
    expect(r.status).toBe(200);
    expect(r.content.length).toBeGreaterThan(0);
  });

  it("test_categories_tree", async () => {
    const r = await apiClient.get("/api/v1/categories?include_children=true");
    expect(r.status).toBe(200);
    const trees = await r.json<Array<{ children: unknown[] }>>();
    expect(trees.length).toBeGreaterThanOrEqual(7);
    expect(trees.every((category) => "children" in category)).toBe(true);
  });

  it("test_tags_on_ledger", async () => {
    const expenseCategoryId = await getCategoryId("외식", "식비");

    const txRes = await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "expense",
        amount: 10000,
        category_id: expenseCategoryId,
        tag_names: ["테스트태그"],
      },
    });
    expect(txRes.status).toBe(201);
    const tx = await txRes.json<{ tags: string[] }>();
    expect(tx.tags).toContain("테스트태그");

    const tags = await (await apiClient.get("/api/v1/tags")).json<Array<{ name: string }>>();
    expect(tags.some((tag) => tag.name === "테스트태그")).toBe(true);
  });

  it("test_ledger_summary_by_card", async () => {
    const checkingTypeId = await getAccountTypeId("CHECKING");
    const expenseCategoryId = await getCategoryId("외식", "식비");
    const cardPaymentId = await getPaymentMethodId("카드");

    const account = await (
      await apiClient.post("/api/v1/accounts", {
        json: {
          account_type_id: checkingTypeId,
          name: "카드요약 계좌",
          cash_balance: 500000,
        },
      })
    ).json<{ id: number }>();

    const debitCard = await (
      await apiClient.post("/api/v1/cards", {
        json: {
          name: "체크카드 A",
          card_type: "debit",
          linked_account_id: account.id,
        },
      })
    ).json<{ id: number }>();

    const creditCard = await (
      await apiClient.post("/api/v1/cards", {
        json: {
          name: "신용카드 B",
          card_type: "credit",
          settlement_account_id: account.id,
        },
      })
    ).json<{ id: number }>();

    for (const [cardId, amount] of [
      [debitCard.id, 20000],
      [creditCard.id, 30000],
    ] as const) {
      await apiClient.post("/api/v1/ledger-transactions", {
        json: {
          transaction_date: today,
          type: "expense",
          amount,
          category_id: expenseCategoryId,
          payment_method_id: cardPaymentId,
          card_id: cardId,
        },
      });
    }

    const summary = await apiClient.get(
      `/api/v1/ledger-transactions/summary?year=${year}&month=${month}&group_by=category`,
    );
    expect(summary.status).toBe(200);
    const data = await summary.json<{
      by_card: Array<{ card_name: string; amount: string }>;
    }>();
    expect(data.by_card).toHaveLength(2);
    expect(data.by_card[0].card_name).toBe("신용카드 B");
    expect(Number(data.by_card[0].amount)).toBe(30000);
    expect(data.by_card[1].card_name).toBe("체크카드 A");
    expect(Number(data.by_card[1].amount)).toBe(20000);
  });

  it("test_debit_card_expense_deducts_account", async () => {
    const checkingTypeId = await getAccountTypeId("CHECKING");
    const expenseCategoryId = await getCategoryId("외식", "식비");
    const cardPaymentId = await getPaymentMethodId("카드");

    const account = await (
      await apiClient.post("/api/v1/accounts", {
        json: {
          account_type_id: checkingTypeId,
          name: "KB 입출금",
          institution: "KB국민은행",
          cash_balance: 100000,
        },
      })
    ).json<{ id: number }>();

    const card = await (
      await apiClient.post("/api/v1/cards", {
        json: {
          name: "KB국민 체크카드",
          card_type: "debit",
          institution: "KB국민은행",
          linked_account_id: account.id,
        },
      })
    ).json<{ id: number }>();

    const txRes = await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "expense",
        amount: 15000,
        category_id: expenseCategoryId,
        payment_method_id: cardPaymentId,
        card_id: card.id,
        merchant: "편의점",
      },
    });
    expect(txRes.status).toBe(201);

    const updated = await (
      await apiClient.get(`/api/v1/accounts/${account.id}`)
    ).json<{ cash_balance: string }>();
    expect(Number(updated.cash_balance)).toBe(85000);
  });

  it("test_credit_card_expense_increases_liability", async () => {
    const checkingTypeId = await getAccountTypeId("CHECKING");
    const expenseCategoryId = await getCategoryId("외식", "식비");
    const cardPaymentId = await getPaymentMethodId("카드");

    const account = await (
      await apiClient.post("/api/v1/accounts", {
        json: {
          account_type_id: checkingTypeId,
          name: "결제 계좌",
          cash_balance: 500000,
        },
      })
    ).json<{ id: number }>();

    const card = await (
      await apiClient.post("/api/v1/cards", {
        json: {
          name: "KB국민 신용카드",
          card_type: "credit",
          institution: "KB국민은행",
          settlement_account_id: account.id,
        },
      })
    ).json<{ id: number }>();

    await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: today,
        type: "expense",
        amount: 30000,
        category_id: expenseCategoryId,
        payment_method_id: cardPaymentId,
        card_id: card.id,
        merchant: "마트",
      },
    });

    const liabilities = await (
      await apiClient.get("/api/v1/liabilities")
    ).json<Array<{ name: string; current_balance: string }>>();
    const credit = liabilities.find((item) => item.name === "KB국민 신용카드")!;
    expect(Number(credit.current_balance)).toBe(30000);
  });

  it("test_card_update", async () => {
    const checkingTypeId = await getAccountTypeId("CHECKING");

    const account = await (
      await apiClient.post("/api/v1/accounts", {
        json: {
          account_type_id: checkingTypeId,
          name: "수정용 계좌",
          cash_balance: 100000,
        },
      })
    ).json<{ id: number }>();

    const card = await (
      await apiClient.post("/api/v1/cards", {
        json: {
          name: "수정 전 카드",
          card_type: "debit",
          linked_account_id: account.id,
        },
      })
    ).json<{ id: number }>();

    const patchRes = await apiClient.patch(`/api/v1/cards/${card.id}`, {
      json: { name: "수정 후 카드" },
    });
    expect(patchRes.status).toBe(200);
    const updated = await patchRes.json<{ name: string }>();
    expect(updated.name).toBe("수정 후 카드");
  });

  it("test_credit_card_multiple_installments_and_pay", async () => {
    const checkingTypeId = await getAccountTypeId("CHECKING");
    const account = await (
      await apiClient.post("/api/v1/accounts", {
        json: {
          account_type_id: checkingTypeId,
          name: "할부 결제 계좌",
          cash_balance: 500000,
        },
      })
    ).json<{ id: number }>();

    const card = await (
      await apiClient.post("/api/v1/cards", {
        json: {
          name: "현대카드",
          card_type: "credit",
          settlement_account_id: account.id,
        },
      })
    ).json<{ id: number; linked_liability_id: number }>();

    const liabilityId = card.linked_liability_id;

    // 3개월 할부 + 12개월 할부 동시 등록
    const inst3Res = await apiClient.post(`/api/v1/liabilities/${liabilityId}/installments`, {
      json: {
        name: "모니터",
        total_months: 3,
        remaining_months: 3,
        remaining_amount: 300000,
      },
    });
    expect(inst3Res.status).toBe(201);
    const inst3 = await inst3Res.json<{ id: number }>();

    const inst12Res = await apiClient.post(`/api/v1/liabilities/${liabilityId}/installments`, {
      json: {
        name: "노트북",
        total_months: 12,
        remaining_months: 12,
        remaining_amount: 1200000,
      },
    });
    expect(inst12Res.status).toBe(201);
    const inst12 = await inst12Res.json<{ id: number }>();

    const listRes = await apiClient.get("/api/v1/liabilities");
    expect(listRes.status).toBe(200);
    const liabilities = await listRes.json<
      Array<{
        id: number;
        current_balance: string;
        installments: Array<{
          id: number;
          name: string;
          total_months: number;
          remaining_months: number;
          remaining_amount: string;
        }>;
      }>
    >();
    const target = liabilities.find((item) => item.id === liabilityId)!;
    expect(Number(target.current_balance)).toBe(1500000);
    expect(target.installments).toHaveLength(2);
    expect(target.installments.map((i) => i.total_months)).toEqual([3, 12]);

    // 3개월 할부 1회 납부
    const payRes = await apiClient.post(
      `/api/v1/liabilities/${liabilityId}/installments/${inst3.id}/pay`,
    );
    expect(payRes.status).toBe(200);
    const paid = await payRes.json<{ remaining_months: number; remaining_amount: string }>();
    expect(paid.remaining_months).toBe(2);
    expect(Number(paid.remaining_amount)).toBe(200000);

    // 12개월 할부 금액 수정 (1,200,000 -> 1,000,000)
    const patchRes = await apiClient.patch(
      `/api/v1/liabilities/${liabilityId}/installments/${inst12.id}`,
      { json: { remaining_amount: 1000000, remaining_months: 10 } },
    );
    expect(patchRes.status).toBe(200);

    const afterEditList = await (await apiClient.get("/api/v1/liabilities")).json<
      Array<{ id: number; current_balance: string }>
    >();
    expect(Number(afterEditList.find((item) => item.id === liabilityId)!.current_balance)).toBe(
      1200000,
    );

    // 3개월 할부 삭제 시 남은 200,000 차감
    const delRes = await apiClient.delete(
      `/api/v1/liabilities/${liabilityId}/installments/${inst3.id}`,
    );
    expect(delRes.status).toBe(204);

    const finalList = await (await apiClient.get("/api/v1/liabilities")).json<
      Array<{ id: number; current_balance: string; installments: Array<{ id: number }> }>
    >();
    const finalTarget = finalList.find((item) => item.id === liabilityId)!;
    expect(Number(finalTarget.current_balance)).toBe(1000000);
    expect(finalTarget.installments).toHaveLength(1);
  });

  it("test_recurring_transfer_sort_without_ledger_effect", async () => {
    const checkingTypeId = await getAccountTypeId("CHECKING");
    const savingsTypeId = await getAccountTypeId("SAVINGS");

    const fromRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: checkingTypeId, name: "정기출금통장", cash_balance: 2000000 },
    });
    const toARes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: savingsTypeId, name: "청년적금A", cash_balance: 500000 },
    });
    const toBRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: savingsTypeId, name: "청년적금B", cash_balance: 300000 },
    });
    const fromAccount = await fromRes.json<{ id: number }>();
    const toAccountA = await toARes.json<{ id: number }>();
    const toAccountB = await toBRes.json<{ id: number }>();

    // 동일 계좌·누락 계좌 검증
    const sameRes = await apiClient.post("/api/v1/recurring-items", {
      json: {
        type: "transfer",
        amount: 300000,
        account_id: fromAccount.id,
        to_account_id: fromAccount.id,
        day_of_month: 10,
      },
    });
    expect(sameRes.status).toBe(400);

    const missingToRes = await apiClient.post("/api/v1/recurring-items", {
      json: {
        type: "transfer",
        amount: 300000,
        account_id: fromAccount.id,
        day_of_month: 10,
      },
    });
    expect(missingToRes.status).toBe(400);

    // 같은 금액·메모 없는 정기 이체 2건을 역순 day_of_month로 등록
    const item31Res = await apiClient.post("/api/v1/recurring-items", {
      json: {
        type: "transfer",
        amount: 300000,
        account_id: fromAccount.id,
        to_account_id: toAccountB.id,
        merchant: "청년적금B",
        day_of_month: 31,
      },
    });
    expect(item31Res.status).toBe(201);
    const item31 = await item31Res.json<{
      id: number;
      type: string;
      category: { name: string };
      payment_method: { name: string } | null;
      account_name: string | null;
      to_account_name: string | null;
      day_of_month: number;
    }>();
    expect(item31.type).toBe("transfer");
    expect(item31.category.name).toBe("내부이체");
    expect(item31.payment_method?.name).toBe("계좌이체");
    expect(item31.account_name).toBe("정기출금통장");
    expect(item31.to_account_name).toBe("청년적금B");
    expect(item31.day_of_month).toBe(31);

    const item5Res = await apiClient.post("/api/v1/recurring-items", {
      json: {
        type: "transfer",
        amount: 300000,
        account_id: fromAccount.id,
        to_account_id: toAccountA.id,
        merchant: "청년적금A",
        day_of_month: 5,
      },
    });
    expect(item5Res.status).toBe(201);
    const item5 = await item5Res.json<{ id: number }>();

    // 목록이 day_of_month 오름차순으로 정렬됨
    const listRes = await apiClient.get("/api/v1/recurring-items");
    const list = await listRes.json<Array<{ id: number; day_of_month: number }>>();
    const transferDays = list
      .filter((item) => item.id === item5.id || item.id === item31.id)
      .map((item) => item.day_of_month);
    expect(transferDays).toEqual([5, 31]);

    const { prisma } = await import("@/lib/db");
    expect(await prisma.ledgerTransaction.count()).toBe(0);
    const generate = await apiClient.post("/api/v1/recurring-items/generate", {
      json: { year: 2026, month: 2 },
    });
    expect(generate.status).toBe(410);
    expect(await prisma.ledgerTransaction.count()).toBe(0);

    // 계좌 잔액은 변경되지 않음
    const fromAfter = await (await apiClient.get(`/api/v1/accounts/${fromAccount.id}`)).json<{
      cash_balance: string;
    }>();
    const toAAfter = await (await apiClient.get(`/api/v1/accounts/${toAccountA.id}`)).json<{
      cash_balance: string;
    }>();
    expect(Number(fromAfter.cash_balance)).toBe(2000000);
    expect(Number(toAAfter.cash_balance)).toBe(500000);

    // PATCH로 이체일 수정 확인
    const patchRes = await apiClient.patch(`/api/v1/recurring-items/${item31.id}`, {
      json: { day_of_month: 2 },
    });
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json<{ day_of_month: number }>();
    expect(patched.day_of_month).toBe(2);
  });
});
