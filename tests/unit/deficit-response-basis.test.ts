import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";

import {
  computeDeficitResponseByBasis,
  type DeficitLedgerTransactionInput,
} from "@/lib/services/deficit-response";
import {
  computeLinkedNetExpenseBreakdown,
  indexLinkedSettlements,
} from "@/lib/services/ledger-comparison";

function tx(
  partial: Partial<DeficitLedgerTransactionInput> &
    Pick<DeficitLedgerTransactionInput, "id" | "transaction_date" | "type" | "amount">,
): DeficitLedgerTransactionInput {
  return {
    linked_transaction_id: null,
    category_key: null,
    is_fixed: false,
    ...partial,
  };
}

describe("computeDeficitResponseByBasis", () => {
  it("적자 판정은 basis와 무관하게 항상 실소비(net_expense) 기준이다", () => {
    const transactions = [
      tx({ id: 1, transaction_date: "2027-01-10", type: "expense", amount: new Decimal(250_000), category_key: "식비" }),
      tx({ id: 2, transaction_date: "2027-01-11", type: "reimbursement_in", amount: new Decimal(100_000), linked_transaction_id: 1 }),
    ];

    const gross = computeDeficitResponseByBasis({
      year: 2027,
      month: 1,
      basis: "gross",
      income: new Decimal(200_000),
      budgets: [{ categoryKey: "식비", budget: new Decimal(200_000) }],
      transactions,
      recurringItems: [],
    });

    // 결제 총액(250,000)은 수입(200,000)을 넘지만 실소비(150,000)는 수입 이하 → 흑자
    expect(gross.basis).toBe("gross");
    expect(gross.isDeficit).toBe(false);
    expect(gross.deficit.toFixed()).toBe("0");
    expect(gross.skippedReason).toBe("NO_DEFICIT");
    expect(gross.gross_expense.toFixed()).toBe("250000");
    expect(gross.net_expense.toFixed()).toBe("150000");
    // 근거(예산 초과)는 gross 기준 유지
    expect(gross.budgetOverruns.items).toHaveLength(1);
    expect(gross.budgetOverruns.items[0].overrun.toFixed()).toBe("50000");
  });

  it("basis=net이면 예산 초과·고정비 비중·미연결 정산 분리가 모두 실소비 기준으로 계산된다", () => {
    const transactions = [
      tx({ id: 1, transaction_date: "2027-01-05", type: "expense", amount: new Decimal(100_000), category_key: "주거", is_fixed: true }),
      tx({ id: 2, transaction_date: "2027-01-06", type: "reimbursement_in", amount: new Decimal(50_000), linked_transaction_id: 1 }),
      tx({ id: 3, transaction_date: "2027-01-10", type: "expense", amount: new Decimal(150_000), category_key: "식비", is_fixed: false }),
      // 월 경계 정산 (2월 입금 → 1월 식비 차감)
      tx({ id: 4, transaction_date: "2027-02-01", type: "reimbursement_in", amount: new Decimal(50_000), linked_transaction_id: 3 }),
      // 미연결 정산 (U_M = 20,000)
      tx({ id: 5, transaction_date: "2027-01-15", type: "reimbursement_in", amount: new Decimal(20_000), linked_transaction_id: null }),
    ];

    const result = computeDeficitResponseByBasis({
      year: 2027,
      month: 1,
      basis: "net",
      income: new Decimal(100_000),
      budgets: [{ categoryKey: "식비", budget: new Decimal(120_000) }],
      transactions,
      recurringItems: [],
    });

    expect(result.basis).toBe("net");
    // 식비 실소비 100,000 <= 예산 120,000 → 초과 해소
    expect(result.budgetOverruns.items).toEqual([]);
    expect(result.budgetOverruns.skippedReason).toBe("NO_OVERRUN");
    // 고정비 50,000 / 변동비 100,000 (합계 150,000, 미연결 20,000은 임의 차감 안 함)
    expect(result.fixedExpense.fixedTotal.toFixed()).toBe("50000");
    expect(result.fixedExpense.variableTotal.toFixed()).toBe("100000");
    expect(result.fixedExpense.grossExpenseTotal.toFixed()).toBe("150000");
    expect(result.fixedExpense.fixedRatioPercent?.toFixed(2)).toBe("33.33");
    // 월 실소비: 250,000 - 100,000(연결) - 20,000(미연결) = 130,000 → 적자 30,000
    expect(result.net_expense.toFixed()).toBe("130000");
    expect(result.isDeficit).toBe(true);
    expect(result.deficit.toFixed()).toBe("30000");
    expect(result.unallocated_reimbursement_offset.toFixed()).toBe("20000");
  });

  it("topIncreases는 직전 3개월 평균도 같은 basis(gross/net)로 계산해 비교 기준을 일치시킨다", () => {
    const transactions = [
      // 직전 3개월(2026-10, 11, 12): 매월 120,000원 결제 + 60,000원 더치페이 정산 → 실소비 60,000원/월
      tx({ id: 1, transaction_date: "2026-10-10", type: "expense", amount: new Decimal(120_000), category_key: "모임" }),
      tx({ id: 2, transaction_date: "2026-10-11", type: "reimbursement_in", amount: new Decimal(60_000), linked_transaction_id: 1 }),
      tx({ id: 3, transaction_date: "2026-11-10", type: "expense", amount: new Decimal(120_000), category_key: "모임" }),
      tx({ id: 4, transaction_date: "2026-11-11", type: "reimbursement_in", amount: new Decimal(60_000), linked_transaction_id: 3 }),
      tx({ id: 5, transaction_date: "2026-12-10", type: "expense", amount: new Decimal(120_000), category_key: "모임" }),
      tx({ id: 6, transaction_date: "2026-12-11", type: "reimbursement_in", amount: new Decimal(60_000), linked_transaction_id: 5 }),
      // 당월(2027-01): 120,000원 결제 + 30,000원 더치페이 정산 → 실소비 90,000원
      tx({ id: 7, transaction_date: "2027-01-10", type: "expense", amount: new Decimal(120_000), category_key: "모임" }),
      tx({ id: 8, transaction_date: "2027-01-11", type: "reimbursement_in", amount: new Decimal(30_000), linked_transaction_id: 7 }),
    ];

    // gross 기준: 당월 120,000 vs 평균 120,000 → 증가 없음
    const gross = computeDeficitResponseByBasis({
      year: 2027,
      month: 1,
      basis: "gross",
      income: new Decimal(100_000),
      budgets: null,
      transactions,
      recurringItems: [],
    });
    expect(gross.topIncreases.items).toEqual([]);

    // net 기준: 당월 90,000 vs 평균 60,000 → +30,000원 (+50.00%) 증가 검출
    const net = computeDeficitResponseByBasis({
      year: 2027,
      month: 1,
      basis: "net",
      income: new Decimal(100_000),
      budgets: null,
      transactions,
      recurringItems: [],
    });
    expect(net.topIncreases.items).toHaveLength(1);
    expect(net.topIncreases.items[0].categoryKey).toBe("모임");
    expect(net.topIncreases.items[0].current.toFixed()).toBe("90000");
    expect(net.topIncreases.items[0].avg3m.toFixed()).toBe("60000");
    expect(net.topIncreases.items[0].delta.toFixed()).toBe("30000");
    expect(net.topIncreases.items[0].changeRatePercent?.toFixed(2)).toBe("50.00");
  });

  it("basis 생략 시 기본값은 gross이며 budgets=null이면 NO_DATA 폴백을 유지한다", () => {
    const result = computeDeficitResponseByBasis({
      year: 2027,
      month: 1,
      income: new Decimal(300_000),
      budgets: null,
      transactions: [],
      recurringItems: [],
    });

    expect(result.basis).toBe("gross");
    expect(result.budgetOverruns.skippedReason).toBe("NO_DATA");
    expect(result.unallocated_reimbursement_offset.toFixed()).toBe("0");
    expect(result.fixedExpense.fixedRatioPercent).toBeNull();
  });

  it("사전 생성한 index와 currentBreakdown을 주입하면 transactions 없이도 동일한 결과를 반환한다", () => {
    const transactions = [
      tx({ id: 1, transaction_date: "2026-12-10", type: "expense", amount: new Decimal(100_000), category_key: "식비" }),
      tx({ id: 2, transaction_date: "2026-12-11", type: "reimbursement_in", amount: new Decimal(40_000), linked_transaction_id: 1 }),
      tx({ id: 3, transaction_date: "2027-01-05", type: "expense", amount: new Decimal(80_000), category_key: "주거", is_fixed: true }),
      tx({ id: 4, transaction_date: "2027-01-06", type: "reimbursement_in", amount: new Decimal(20_000), linked_transaction_id: 3 }),
      tx({ id: 5, transaction_date: "2027-01-10", type: "expense", amount: new Decimal(100_000), category_key: "식비", is_fixed: false }),
      tx({ id: 6, transaction_date: "2027-01-11", type: "reimbursement_in", amount: new Decimal(50_000), linked_transaction_id: 5 }),
    ];

    const index = indexLinkedSettlements(transactions);
    const currentBreakdown = computeLinkedNetExpenseBreakdown({ year: 2027, month: 1, index });

    const direct = computeDeficitResponseByBasis({
      year: 2027,
      month: 1,
      basis: "net",
      income: new Decimal(100_000),
      budgets: [{ categoryKey: "식비", budget: new Decimal(60_000) }],
      transactions,
      recurringItems: [],
    });

    const reused = computeDeficitResponseByBasis({
      year: 2027,
      month: 1,
      basis: "net",
      income: new Decimal(100_000),
      budgets: [{ categoryKey: "식비", budget: new Decimal(60_000) }],
      index,
      currentBreakdown,
      recurringItems: [],
    });

    expect(reused.isDeficit).toBe(direct.isDeficit);
    expect(reused.net_expense.toFixed()).toBe("110000");
    expect(reused.fixedExpense.fixedTotal.toFixed()).toBe("60000");
    expect(reused.fixedExpense.variableTotal.toFixed()).toBe("50000");
    expect(reused.topIncreases.items).toEqual(direct.topIncreases.items);
    expect(reused.budgetOverruns.items).toEqual(direct.budgetOverruns.items);
  });
});
