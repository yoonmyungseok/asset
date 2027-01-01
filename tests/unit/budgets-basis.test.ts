import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";

import {
  computeBudgetPerformanceByBasis,
  type BudgetPerformanceCalculationRow,
} from "@/lib/services/budgets";
import {
  computeLinkedNetExpenseBreakdown,
  indexLinkedSettlements,
  type SettlementLedgerTransactionInput,
} from "@/lib/services/ledger-comparison";

function tx(
  partial: Partial<SettlementLedgerTransactionInput> &
    Pick<SettlementLedgerTransactionInput, "id" | "transaction_date" | "type" | "amount">,
): SettlementLedgerTransactionInput {
  return {
    linked_transaction_id: null,
    category_key: null,
    ...partial,
  };
}

const sampleBudgets: BudgetPerformanceCalculationRow[] = [
  { id: 1, category_id: 10, category_name: "식비", budget: new Decimal(100_000) },
  { id: 2, category_id: 20, category_name: "교통", budget: new Decimal(50_000) },
];

describe("computeBudgetPerformanceByBasis", () => {
  it("기본값(basis 생략)은 결제 총액(gross) 기준으로 계산하고 미연결 정산액은 0원으로 반환한다", () => {
    const result = computeBudgetPerformanceByBasis({
      year: 2027,
      month: 1,
      budgets: sampleBudgets,
      transactions: [
        tx({ id: 1, transaction_date: "2027-01-05", type: "expense", amount: new Decimal(120_000), category_key: "식비" }),
        tx({ id: 2, transaction_date: "2027-01-06", type: "reimbursement_in", amount: new Decimal(40_000), linked_transaction_id: 1 }),
        tx({ id: 3, transaction_date: "2027-01-07", type: "reimbursement_in", amount: new Decimal(10_000) }),
      ],
    });

    expect(result.basis).toBe("gross");
    expect(result.unallocated_reimbursement_offset.toFixed()).toBe("0");

    const food = result.items.find((item) => item.category_name === "식비")!;
    expect(food.spent.toFixed()).toBe("120000");
    expect(food.overrun.toFixed()).toBe("20000");
    expect(food.is_overrun).toBe(true);
    expect(food.usage_rate_percent?.toFixed(2)).toBe("120.00");
  });

  it("basis=net이면 연결 정산을 차감해 예산 초과가 해소되고 정렬 순서도 재계산된다", () => {
    const transactions = [
      tx({ id: 1, transaction_date: "2027-01-05", type: "expense", amount: new Decimal(120_000), category_key: "식비" }),
      // 2월 입금이어도 1월 원거래 귀속으로 차감
      tx({ id: 2, transaction_date: "2027-02-02", type: "reimbursement_in", amount: new Decimal(40_000), linked_transaction_id: 1 }),
      tx({ id: 3, transaction_date: "2027-01-10", type: "expense", amount: new Decimal(60_000), category_key: "교통" }),
    ];

    const gross = computeBudgetPerformanceByBasis({
      year: 2027,
      month: 1,
      basis: "gross",
      budgets: sampleBudgets,
      transactions,
    });
    expect(gross.items.map((item) => item.category_name)).toEqual(["식비", "교통"]);

    const net = computeBudgetPerformanceByBasis({
      year: 2027,
      month: 1,
      basis: "net",
      budgets: sampleBudgets,
      transactions,
    });
    expect(net.basis).toBe("net");
    // 식비 실소비 80,000(초과 없음) < 교통 60,000(초과 10,000)
    expect(net.items.map((item) => item.category_name)).toEqual(["교통", "식비"]);
    const food = net.items.find((item) => item.category_name === "식비")!;
    expect(food.spent.toFixed()).toBe("80000");
    expect(food.overrun.toFixed()).toBe("0");
    expect(food.is_overrun).toBe(false);
    expect(food.usage_rate_percent?.toFixed(2)).toBe("80.00");
  });

  it("미연결 정산액(G3)은 카테고리 예산에서 임의 차감하지 않고 unallocated_reimbursement_offset으로 분리한다", () => {
    const result = computeBudgetPerformanceByBasis({
      year: 2027,
      month: 1,
      basis: "net",
      budgets: sampleBudgets,
      transactions: [
        tx({ id: 1, transaction_date: "2027-01-05", type: "expense", amount: new Decimal(110_000), category_key: "식비" }),
        tx({ id: 2, transaction_date: "2027-01-08", type: "reimbursement_in", amount: new Decimal(30_000), linked_transaction_id: null }),
        tx({ id: 3, transaction_date: "2027-01-09", type: "reimbursement_out", amount: new Decimal(10_000) }),
      ],
    });

    const food = result.items.find((item) => item.category_name === "식비")!;
    expect(food.spent.toFixed()).toBe("110000");
    expect(food.is_overrun).toBe(true);
    expect(result.unallocated_reimbursement_offset.toFixed()).toBe("20000");
  });

  it("비소비성 시스템 카테고리(내부이체·반환예정)는 방어적으로 제외하고 예산 0원은 usage_rate_percent가 null이다", () => {
    const result = computeBudgetPerformanceByBasis({
      year: 2027,
      month: 1,
      basis: "net",
      budgets: [
        { id: 1, category_id: 90, category_name: "내부이체", budget: new Decimal(100_000) },
        { id: 2, category_id: 91, category_name: "반환예정", budget: new Decimal(100_000) },
        { id: 3, category_id: 30, category_name: "여가", budget: new Decimal(0) },
      ],
      transactions: [
        tx({ id: 1, transaction_date: "2027-01-05", type: "expense", amount: new Decimal(15_000), category_key: "여가" }),
      ],
    });

    expect(result.items).toHaveLength(1);
    expect(result.items[0].category_name).toBe("여가");
    expect(result.items[0].usage_rate_percent).toBeNull();
    expect(result.items[0].overrun.toFixed()).toBe("15000");
    expect(result.items[0].is_overrun).toBe(true);
  });

  it("대납 회수(G2) 연결 거래는 예산 실적에 영향을 주지 않고 지출 미연결 차감에도 섞이지 않는다", () => {
    const result = computeBudgetPerformanceByBasis({
      year: 2027,
      month: 1,
      basis: "net",
      budgets: sampleBudgets,
      transactions: [
        tx({ id: 1, transaction_date: "2027-01-02", type: "reimbursement_out", amount: new Decimal(50_000) }),
        tx({ id: 2, transaction_date: "2027-01-03", type: "reimbursement_in", amount: new Decimal(50_000), linked_transaction_id: 1 }),
        tx({ id: 3, transaction_date: "2027-01-05", type: "expense", amount: new Decimal(100_000), category_key: "식비" }),
      ],
    });

    const food = result.items.find((item) => item.category_name === "식비")!;
    expect(food.spent.toFixed()).toBe("100000");
    expect(result.unallocated_reimbursement_offset.toFixed()).toBe("0");
  });

  it("precomputedBreakdown 또는 index를 주입하면 transactions 없이도 동일한 결과를 반환한다", () => {
    const transactions = [
      tx({ id: 1, transaction_date: "2027-01-05", type: "expense", amount: new Decimal(120_000), category_key: "식비" }),
      tx({ id: 2, transaction_date: "2027-01-06", type: "reimbursement_in", amount: new Decimal(30_000), linked_transaction_id: 1 }),
      tx({ id: 3, transaction_date: "2027-01-08", type: "reimbursement_in", amount: new Decimal(5_000) }),
    ];

    const index = indexLinkedSettlements(transactions);
    const breakdown = computeLinkedNetExpenseBreakdown({ year: 2027, month: 1, index });

    const fromIndex = computeBudgetPerformanceByBasis({
      year: 2027,
      month: 1,
      basis: "net",
      budgets: sampleBudgets,
      index,
    });
    const fromBreakdown = computeBudgetPerformanceByBasis({
      year: 2027,
      month: 1,
      basis: "net",
      budgets: sampleBudgets,
      precomputedBreakdown: breakdown,
    });

    expect(fromIndex.items.map((item) => item.spent.toFixed())).toEqual(
      fromBreakdown.items.map((item) => item.spent.toFixed()),
    );
    expect(fromBreakdown.unallocated_reimbursement_offset.toFixed()).toBe("5000");
    expect(fromBreakdown.items.find((item) => item.category_name === "식비")?.spent.toFixed()).toBe(
      "90000",
    );
  });
});
