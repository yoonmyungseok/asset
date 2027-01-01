import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";

import {
  computeLinkedNetExpenseBreakdown,
  computeNetExpenseBreakdown,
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

describe("computeLinkedNetExpenseBreakdown", () => {
  it("동월 더치페이 연결 정산(G1)은 원거래와 카테고리 실소비에서 직접 차감한다", () => {
    const result = computeLinkedNetExpenseBreakdown({
      year: 2027,
      month: 1,
      transactions: [
        tx({ id: 1, transaction_date: "2027-01-10", type: "expense", amount: new Decimal(20_000), category_key: "식비" }),
        tx({ id: 2, transaction_date: "2027-01-10", type: "reimbursement_in", amount: new Decimal(10_000), linked_transaction_id: 1 }),
      ],
    });

    expect(result.gross_expense.toFixed()).toBe("20000");
    expect(result.linked_reimbursement_in_total.toFixed()).toBe("10000");
    expect(result.linked_expense_offset.toFixed()).toBe("10000");
    expect(result.linked_out_repaid_total.toFixed()).toBe("0");
    expect(result.unlinked_reimbursement_offset.toFixed()).toBe("0");
    expect(result.net_expense.toFixed()).toBe("10000");
    expect(result.unapplied_reimbursement_excess.toFixed()).toBe("0");
    expect(result.by_category).toHaveLength(1);
    expect(result.by_category[0].category_key).toBe("식비");
    expect(result.by_category[0].gross_amount.toFixed()).toBe("20000");
    expect(result.by_category[0].linked_offset.toFixed()).toBe("10000");
    expect(result.by_category[0].net_amount.toFixed()).toBe("10000");
    expect(result.by_category[0].gross_ratio.toFixed(2)).toBe("100.00");
    expect(result.by_category[0].net_ratio.toFixed(2)).toBe("100.00");
  });

  it("월 경계 더치페이(12월 결제 → 1월 입금)는 원거래 귀속월(12월)에만 반영된다", () => {
    const transactions = [
      tx({ id: 1, transaction_date: "2026-12-31", type: "expense", amount: new Decimal(20_000), category_key: "식비" }),
      tx({ id: 2, transaction_date: "2027-01-02", type: "reimbursement_in", amount: new Decimal(10_000), linked_transaction_id: 1 }),
    ];

    const dec = computeLinkedNetExpenseBreakdown({ year: 2026, month: 12, transactions });
    expect(dec.gross_expense.toFixed()).toBe("20000");
    expect(dec.linked_expense_offset.toFixed()).toBe("10000");
    expect(dec.net_expense.toFixed()).toBe("10000");
    expect(dec.by_category[0].net_amount.toFixed()).toBe("10000");

    const jan = computeLinkedNetExpenseBreakdown({ year: 2027, month: 1, transactions });
    expect(jan.gross_expense.toFixed()).toBe("0");
    expect(jan.linked_expense_offset.toFixed()).toBe("0");
    expect(jan.unlinked_reimbursement_in_total.toFixed()).toBe("0");
    expect(jan.net_expense.toFixed()).toBe("0");
    expect(jan.unapplied_reimbursement_excess.toFixed()).toBe("0");
  });

  it("미회수 반환예정(G3)과 식비 연결 더치페이(G1)가 같은 달에 있어도 차감이 사라지지 않는다", () => {
    const result = computeLinkedNetExpenseBreakdown({
      year: 2027,
      month: 1,
      transactions: [
        tx({ id: 1, transaction_date: "2027-01-03", type: "reimbursement_out", amount: new Decimal(50_000) }),
        tx({ id: 2, transaction_date: "2027-01-05", type: "expense", amount: new Decimal(20_000), category_key: "식비" }),
        tx({ id: 3, transaction_date: "2027-01-06", type: "reimbursement_in", amount: new Decimal(10_000), linked_transaction_id: 2 }),
      ],
    });

    // 현행 미연결 공식으로는 max(0, 10,000 - 50,000) = 0이 되어 20,000원이 되는 버그가 있었다.
    expect(result.gross_expense.toFixed()).toBe("20000");
    expect(result.linked_expense_offset.toFixed()).toBe("10000");
    expect(result.unlinked_reimbursement_out_total.toFixed()).toBe("50000");
    expect(result.unlinked_reimbursement_in_total.toFixed()).toBe("0");
    expect(result.unlinked_reimbursement_offset.toFixed()).toBe("0");
    expect(result.net_expense.toFixed()).toBe("10000");
  });

  it("대납 회수(G2)는 실소비에서 차감하지 않고 원거래(reimbursement_out)도 G3 상계에서 제외한다", () => {
    const result = computeLinkedNetExpenseBreakdown({
      year: 2027,
      month: 1,
      transactions: [
        tx({ id: 1, transaction_date: "2027-01-02", type: "reimbursement_out", amount: new Decimal(50_000) }),
        // 부분 회수(30,000원) 상태에서도 잔여 20,000원이 미연결 반환입금을 상계하면 안 된다.
        tx({ id: 2, transaction_date: "2027-01-05", type: "reimbursement_in", amount: new Decimal(30_000), linked_transaction_id: 1 }),
        tx({ id: 3, transaction_date: "2027-01-06", type: "expense", amount: new Decimal(20_000), category_key: "식비" }),
        tx({ id: 4, transaction_date: "2027-01-07", type: "reimbursement_in", amount: new Decimal(5_000), linked_transaction_id: null }),
      ],
    });

    expect(result.linked_out_repaid_total.toFixed()).toBe("30000");
    expect(result.linked_expense_offset.toFixed()).toBe("0");
    expect(result.unlinked_reimbursement_out_total.toFixed()).toBe("0");
    expect(result.unlinked_reimbursement_in_total.toFixed()).toBe("5000");
    expect(result.unlinked_reimbursement_offset.toFixed()).toBe("5000");
    expect(result.unallocated_reimbursement_offset.toFixed()).toBe("5000");
    expect(result.net_expense.toFixed()).toBe("15000");
    // 미연결 정산액은 카테고리 실소비에서 임의 차감하지 않는다.
    expect(result.by_category[0].net_amount.toFixed()).toBe("20000");
  });

  it("분할 정산(1:N, 월 경계 포함)을 원거래 귀속월에 합산 차감한다", () => {
    const result = computeLinkedNetExpenseBreakdown({
      year: 2027,
      month: 1,
      transactions: [
        tx({ id: 1, transaction_date: "2027-01-15", type: "expense", amount: new Decimal(30_000), category_key: "모임" }),
        tx({ id: 2, transaction_date: "2027-01-16", type: "reimbursement_in", amount: new Decimal(10_000), linked_transaction_id: 1 }),
        tx({ id: 3, transaction_date: "2027-02-01", type: "reimbursement_in", amount: new Decimal(10_000), linked_transaction_id: 1 }),
      ],
    });

    expect(result.gross_expense.toFixed()).toBe("30000");
    expect(result.linked_reimbursement_in_total.toFixed()).toBe("20000");
    expect(result.linked_expense_offset.toFixed()).toBe("20000");
    expect(result.net_expense.toFixed()).toBe("10000");
    expect(result.by_category[0].net_amount.toFixed()).toBe("10000");
  });

  it("모든 정산 거래가 미연결이면 현행 computeNetExpenseBreakdown 결과와 동일하다", () => {
    const legacy = computeNetExpenseBreakdown({
      grossExpense: new Decimal(100_000),
      reimbursementOut: new Decimal(50_000),
      reimbursementIn: new Decimal(80_000),
    });

    const linked = computeLinkedNetExpenseBreakdown({
      year: 2027,
      month: 1,
      transactions: [
        tx({ id: 1, transaction_date: "2027-01-01", type: "expense", amount: new Decimal(100_000), category_key: "생활" }),
        tx({ id: 2, transaction_date: "2027-01-02", type: "reimbursement_out", amount: new Decimal(50_000) }),
        tx({ id: 3, transaction_date: "2027-01-03", type: "reimbursement_in", amount: new Decimal(80_000) }),
      ],
    });

    expect(linked.gross_expense.toFixed()).toBe(legacy.gross_expense.toFixed());
    expect(linked.unlinked_reimbursement_offset.toFixed()).toBe(legacy.expense_offset.toFixed());
    expect(linked.net_expense.toFixed()).toBe(legacy.net_expense.toFixed());
    expect(linked.unapplied_reimbursement_excess.toFixed()).toBe(
      legacy.unapplied_reimbursement_excess.toFixed(),
    );
  });

  it("G1 연결 차감과 G3 미연결 차감이 동시에 있고 결제 총액을 초과하면 하한 0원과 초과분을 유지한다", () => {
    const result = computeLinkedNetExpenseBreakdown({
      year: 2027,
      month: 1,
      transactions: [
        tx({ id: 1, transaction_date: "2027-01-05", type: "expense", amount: new Decimal(30_000), category_key: "식비" }),
        tx({ id: 2, transaction_date: "2027-01-06", type: "reimbursement_in", amount: new Decimal(20_000), linked_transaction_id: 1 }),
        tx({ id: 3, transaction_date: "2027-01-07", type: "reimbursement_in", amount: new Decimal(25_000), linked_transaction_id: null }),
      ],
    });

    expect(result.linked_expense_offset.toFixed()).toBe("20000");
    expect(result.unlinked_reimbursement_offset.toFixed()).toBe("25000");
    expect(result.net_expense.toFixed()).toBe("0");
    expect(result.linked_reimbursement_excess.toFixed()).toBe("0");
    expect(result.unlinked_reimbursement_excess.toFixed()).toBe("15000");
    expect(result.unapplied_reimbursement_excess.toFixed()).toBe("15000");
  });

  it("원거래 금액을 초과한 연결 정산은 원거래 금액까지만 차감하고 linked 초과분으로 분리한다", () => {
    const result = computeLinkedNetExpenseBreakdown({
      year: 2027,
      month: 1,
      transactions: [
        tx({ id: 1, transaction_date: "2027-01-05", type: "expense", amount: new Decimal(20_000), category_key: "식비" }),
        tx({ id: 2, transaction_date: "2027-01-06", type: "reimbursement_in", amount: new Decimal(25_000), linked_transaction_id: 1 }),
      ],
    });

    expect(result.linked_reimbursement_in_total.toFixed()).toBe("25000");
    expect(result.linked_expense_offset.toFixed()).toBe("20000");
    expect(result.net_expense.toFixed()).toBe("0");
    expect(result.linked_reimbursement_excess.toFixed()).toBe("5000");
    expect(result.unapplied_reimbursement_excess.toFixed()).toBe("5000");
    expect(result.by_category[0].net_amount.toFixed()).toBe("0");
  });

  it("다중 카테고리 비중(gross_ratio, net_ratio)과 Date 객체·0 이하 금액·고아 참조를 안전하게 처리한다", () => {
    const result = computeLinkedNetExpenseBreakdown({
      year: 2027,
      month: 1,
      transactions: [
        tx({ id: 1, transaction_date: new Date("2027-01-10T00:00:00.000Z"), type: "expense", amount: new Decimal(40_000), category_key: "식비" }),
        tx({ id: 2, transaction_date: new Date("2027-01-11T00:00:00.000Z"), type: "expense", amount: new Decimal(10_000), category_key: "교통" }),
        tx({ id: 3, transaction_date: new Date("2027-01-12T00:00:00.000Z"), type: "reimbursement_in", amount: new Decimal(30_000), linked_transaction_id: 1 }),
        // 0원/음수 정산 및 원거래가 없는 고아 참조·허용 불가 유형 연결은 무시
        tx({ id: 4, transaction_date: "2027-01-12", type: "reimbursement_in", amount: new Decimal(0), linked_transaction_id: 1 }),
        tx({ id: 5, transaction_date: "2027-01-12", type: "reimbursement_in", amount: new Decimal(-5_000), linked_transaction_id: 1 }),
        tx({ id: 6, transaction_date: "2027-01-12", type: "reimbursement_in", amount: new Decimal(9_999), linked_transaction_id: 999 }),
        tx({ id: 7, transaction_date: "2027-01-12", type: "income", amount: new Decimal(100_000) }),
        tx({ id: 8, transaction_date: "2027-01-12", type: "reimbursement_in", amount: new Decimal(5_000), linked_transaction_id: 7 }),
      ],
    });

    expect(result.gross_expense.toFixed()).toBe("50000");
    expect(result.linked_expense_offset.toFixed()).toBe("30000");
    expect(result.unlinked_reimbursement_in_total.toFixed()).toBe("0");
    expect(result.net_expense.toFixed()).toBe("20000");
    // 실소비 기준 식비 10,000(50%) / 교통 10,000(50%), 동률 시 카테고리명 오름차순(교통 → 식비)
    expect(result.by_category.map((row) => row.category_key)).toEqual(["교통", "식비"]);
    expect(result.by_category[0].gross_ratio.toFixed(2)).toBe("20.00");
    expect(result.by_category[0].net_ratio.toFixed(2)).toBe("50.00");
    expect(result.by_category[1].gross_ratio.toFixed(2)).toBe("80.00");
    expect(result.by_category[1].net_ratio.toFixed(2)).toBe("50.00");
  });

  it("Decimal 소수 금액을 정밀도 손실 없이 계산한다", () => {
    const result = computeLinkedNetExpenseBreakdown({
      year: 2027,
      month: 1,
      transactions: [
        tx({ id: 1, transaction_date: "2027-01-10", type: "expense", amount: new Decimal("10000.55"), category_key: "식비" }),
        tx({ id: 2, transaction_date: "2027-01-11", type: "reimbursement_in", amount: new Decimal("3000.45"), linked_transaction_id: 1 }),
        tx({ id: 3, transaction_date: "2027-01-12", type: "reimbursement_in", amount: new Decimal("1000.10"), linked_transaction_id: null }),
      ],
    });

    expect(result.linked_expense_offset.toFixed(2)).toBe("3000.45");
    expect(result.unlinked_reimbursement_offset.toFixed(2)).toBe("1000.10");
    expect(result.net_expense.toFixed(2)).toBe("6000.00");
  });

  it("indexLinkedSettlements로 1회 인덱싱한 결과를 재사용하면 동일 결과와 고정비·변동비 gross/net을 반환한다", () => {
    const transactions = [
      tx({ id: 1, transaction_date: "2027-01-05", type: "expense", amount: new Decimal(100_000), category_key: "주거", is_fixed: true }),
      tx({ id: 2, transaction_date: "2027-02-01", type: "reimbursement_in", amount: new Decimal(40_000), linked_transaction_id: 1 }),
      tx({ id: 3, transaction_date: "2027-01-10", type: "expense", amount: new Decimal(50_000), category_key: "식비", is_fixed: false }),
      tx({ id: 4, transaction_date: "2027-01-11", type: "reimbursement_in", amount: new Decimal(15_000), linked_transaction_id: 3 }),
      // 미연결 정산액(U_M=10,000)은 고정비/변동비에서 임의 차감하지 않는다.
      tx({ id: 5, transaction_date: "2027-01-12", type: "reimbursement_in", amount: new Decimal(10_000) }),
    ];

    const index = indexLinkedSettlements(transactions);
    const fromIndex = computeLinkedNetExpenseBreakdown({ year: 2027, month: 1, index });
    const direct = computeLinkedNetExpenseBreakdown({ year: 2027, month: 1, transactions });

    expect(fromIndex.fixed_gross_expense.toFixed()).toBe("100000");
    expect(fromIndex.variable_gross_expense.toFixed()).toBe("50000");
    expect(fromIndex.fixed_net_expense.toFixed()).toBe("60000");
    expect(fromIndex.variable_net_expense.toFixed()).toBe("35000");
    expect(fromIndex.net_expense.toFixed()).toBe("85000");
    expect(fromIndex.net_expense.toFixed()).toBe(direct.net_expense.toFixed());
    expect(fromIndex.unallocated_reimbursement_offset.toFixed()).toBe("10000");
  });
});
