import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";

import { computeNetExpenseBreakdown } from "@/lib/services/ledger-comparison";

describe("computeNetExpenseBreakdown", () => {
  it("일반 지출만 있으면 실소비와 결제 총액이 같다", () => {
    const result = computeNetExpenseBreakdown({
      grossExpense: new Decimal(100_000),
      reimbursementOut: new Decimal(0),
      reimbursementIn: new Decimal(0),
    });

    expect(result.gross_expense.toFixed()).toBe("100000");
    expect(result.reimbursement_out_total.toFixed()).toBe("0");
    expect(result.reimbursement_in_total.toFixed()).toBe("0");
    expect(result.expense_offset.toFixed()).toBe("0");
    expect(result.net_expense.toFixed()).toBe("100000");
    expect(result.unapplied_reimbursement_excess.toFixed()).toBe("0");
  });

  it("지출 후 정산(패턴 B) 시 반환입금을 차감한 실소비를 반환한다", () => {
    const result = computeNetExpenseBreakdown({
      grossExpense: new Decimal(100_000),
      reimbursementOut: new Decimal(0),
      reimbursementIn: new Decimal(50_000),
    });

    expect(result.gross_expense.toFixed()).toBe("100000");
    expect(result.expense_offset.toFixed()).toBe("50000");
    expect(result.net_expense.toFixed()).toBe("50000");
    expect(result.unapplied_reimbursement_excess.toFixed()).toBe("0");
  });

  it("왕복 대납(패턴 A)만 있으면 실소비는 0원으로 유지되고 음수가 되지 않는다", () => {
    const result = computeNetExpenseBreakdown({
      grossExpense: new Decimal(0),
      reimbursementOut: new Decimal(50_000),
      reimbursementIn: new Decimal(50_000),
    });

    expect(result.expense_offset.toFixed()).toBe("0");
    expect(result.net_expense.toFixed()).toBe("0");
    expect(result.unapplied_reimbursement_excess.toFixed()).toBe("0");
  });

  it("반환예정 출금만 있는 경우 실소비에 영향을 주지 않는다", () => {
    const result = computeNetExpenseBreakdown({
      grossExpense: new Decimal(80_000),
      reimbursementOut: new Decimal(50_000),
      reimbursementIn: new Decimal(0),
    });

    expect(result.expense_offset.toFixed()).toBe("0");
    expect(result.net_expense.toFixed()).toBe("80000");
    expect(result.unapplied_reimbursement_excess.toFixed()).toBe("0");
  });

  it("왕복 대납과 카드 정산이 혼재(A+B)하면 반환예정을 먼저 상계한 잔여만 차감한다", () => {
    const result = computeNetExpenseBreakdown({
      grossExpense: new Decimal(100_000),
      reimbursementOut: new Decimal(50_000),
      reimbursementIn: new Decimal(80_000),
    });

    expect(result.expense_offset.toFixed()).toBe("30000");
    expect(result.net_expense.toFixed()).toBe("70000");
    expect(result.unapplied_reimbursement_excess.toFixed()).toBe("0");
  });

  it("반환예정이 반환입금보다 크면 지출 차감액은 0원이다", () => {
    const result = computeNetExpenseBreakdown({
      grossExpense: new Decimal(100_000),
      reimbursementOut: new Decimal(50_000),
      reimbursementIn: new Decimal(20_000),
    });

    expect(result.expense_offset.toFixed()).toBe("0");
    expect(result.net_expense.toFixed()).toBe("100000");
    expect(result.unapplied_reimbursement_excess.toFixed()).toBe("0");
  });

  it("전월 대납 정산 등으로 순 반환입금이 지출을 초과하면 실소비 0원 및 초과분을 기록한다", () => {
    const result = computeNetExpenseBreakdown({
      grossExpense: new Decimal(30_000),
      reimbursementOut: new Decimal(0),
      reimbursementIn: new Decimal(50_000),
    });

    expect(result.expense_offset.toFixed()).toBe("50000");
    expect(result.net_expense.toFixed()).toBe("0");
    expect(result.unapplied_reimbursement_excess.toFixed()).toBe("20000");
  });

  it("Decimal 소수 금액을 정밀도 손실 없이 계산한다", () => {
    const result = computeNetExpenseBreakdown({
      grossExpense: new Decimal("10000.55"),
      reimbursementOut: new Decimal("1000.15"),
      reimbursementIn: new Decimal("3000.45"),
    });

    expect(result.expense_offset.toFixed(2)).toBe("2000.30");
    expect(result.net_expense.toFixed(2)).toBe("8000.25");
    expect(result.unapplied_reimbursement_excess.toFixed(2)).toBe("0.00");
  });
});
