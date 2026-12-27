import type { Prisma, PrismaClient } from "@prisma/client";
import Decimal from "decimal.js";

import { toDecimal } from "@/lib/decimal";
import {
  applySqliteDateRange,
  monthSqliteDateBounds,
} from "@/lib/sqlite-date-filter";

type DbClient = PrismaClient | Prisma.TransactionClient;

export function prevCalendarMonth(year: number, month: number): { year: number; month: number } {
  return month > 1 ? { year, month: month - 1 } : { year: year - 1, month: 12 };
}

export function expenseChangeRate(currentExpense: Decimal, prevExpense: Decimal): Decimal {
  return prevExpense.gt(0)
    ? currentExpense.minus(prevExpense).div(prevExpense).times(100)
    : new Decimal(0);
}

export function incomeChangeRate(currentIncome: Decimal, prevIncome: Decimal): Decimal {
  return prevIncome.gt(0)
    ? currentIncome.minus(prevIncome).div(prevIncome).times(100)
    : new Decimal(0);
}

export type NetExpenseBreakdownInput = {
  grossExpense: Decimal;
  reimbursementOut: Decimal;
  reimbursementIn: Decimal;
};

export type NetExpenseBreakdown = {
  gross_expense: Decimal;
  reimbursement_out_total: Decimal;
  reimbursement_in_total: Decimal;
  /** 반환예정(왕복 대납) 상계 후 실소비에서 차감할 수 있는 순 반환입금 금액 */
  expense_offset: Decimal;
  /** 실소비(결제 총액에서 순 반환입금을 차감, 하한 0원) */
  net_expense: Decimal;
  /** 전월 대납분 정산 등으로 당월 결제 총액을 초과한 미적용 반환입금 */
  unapplied_reimbursement_excess: Decimal;
};

/**
 * 월별 결제 총액과 정산(반환예정·반환입금) 거래로 실소비를 계산한다.
 * 계산식: net_expense = max(0, gross_expense - max(0, reimbursement_in - reimbursement_out))
 * - 현금 왕복 대납(반환예정+반환입금)이 같은 달에 있으면 먼저 상계해 이중 차감을 방지한다.
 * - 원거래 연결 FK가 없는 현행 스키마 기준이며, 월 경계를 넘는 정산으로 초과분이 생기면
 *   실소비 하한을 0원으로 유지하고 unapplied_reimbursement_excess에 남긴다.
 * - 연말정산 카드 공제는 실소비가 아니라 결제 총액(expense) 기준을 그대로 사용한다.
 */
export function computeNetExpenseBreakdown(
  input: NetExpenseBreakdownInput,
): NetExpenseBreakdown {
  const expenseOffset = Decimal.max(
    0,
    input.reimbursementIn.minus(input.reimbursementOut),
  );
  const netExpense = Decimal.max(0, input.grossExpense.minus(expenseOffset));
  const unappliedReimbursementExcess = Decimal.max(
    0,
    expenseOffset.minus(input.grossExpense),
  );

  return {
    gross_expense: input.grossExpense,
    reimbursement_out_total: input.reimbursementOut,
    reimbursement_in_total: input.reimbursementIn,
    expense_offset: expenseOffset,
    net_expense: netExpense,
    unapplied_reimbursement_excess: unappliedReimbursementExcess,
  };
}

/**
 * 지정 월의 지출(결제 총액)·반환예정·반환입금을 집계해 실소비 분해를 반환한다.
 */
export async function aggregateMonthExpenseBreakdown(
  db: DbClient,
  year: number,
  month: number,
): Promise<NetExpenseBreakdown> {
  const { from, to } = monthSqliteDateBounds(year, month);

  const expenseAgg = await db.ledgerTransaction.aggregate({
    where: await applySqliteDateRange({ type: "expense" }, "ledger_transactions", from, to),
    _sum: { amount: true },
  });
  const reimbursementOutAgg = await db.ledgerTransaction.aggregate({
    where: await applySqliteDateRange(
      { type: "reimbursement_out" },
      "ledger_transactions",
      from,
      to,
    ),
    _sum: { amount: true },
  });
  const reimbursementInAgg = await db.ledgerTransaction.aggregate({
    where: await applySqliteDateRange(
      { type: "reimbursement_in" },
      "ledger_transactions",
      from,
      to,
    ),
    _sum: { amount: true },
  });

  return computeNetExpenseBreakdown({
    grossExpense: toDecimal(expenseAgg._sum.amount),
    reimbursementOut: toDecimal(reimbursementOutAgg._sum.amount),
    reimbursementIn: toDecimal(reimbursementInAgg._sum.amount),
  });
}

export async function aggregateMonthLedgerTotals(
  db: DbClient,
  year: number,
  month: number,
): Promise<{ income: Decimal; expense: Decimal }> {
  const { from, to } = monthSqliteDateBounds(year, month);

  const incomeAgg = await db.ledgerTransaction.aggregate({
    where: await applySqliteDateRange({ type: "income" }, "ledger_transactions", from, to),
    _sum: { amount: true },
  });
  const expenseAgg = await db.ledgerTransaction.aggregate({
    where: await applySqliteDateRange({ type: "expense" }, "ledger_transactions", from, to),
    _sum: { amount: true },
  });

  return {
    income: toDecimal(incomeAgg._sum.amount),
    expense: toDecimal(expenseAgg._sum.amount),
  };
}

export type CashflowMonthComparison = {
  prev_month_income: Decimal;
  prev_month_expense: Decimal;
  income_change_rate: Decimal;
  expense_change_rate: Decimal;
};

export async function getCashflowMonthComparison(
  db: DbClient,
  year: number,
  month: number,
  currentIncome: Decimal,
  currentExpense: Decimal,
): Promise<CashflowMonthComparison> {
  const { year: prevYear, month: prevMonth } = prevCalendarMonth(year, month);
  const prevTotals = await aggregateMonthLedgerTotals(db, prevYear, prevMonth);

  return {
    prev_month_income: prevTotals.income,
    prev_month_expense: prevTotals.expense,
    income_change_rate: incomeChangeRate(currentIncome, prevTotals.income).toDecimalPlaces(
      2,
      Decimal.ROUND_HALF_UP,
    ),
    expense_change_rate: expenseChangeRate(currentExpense, prevTotals.expense).toDecimalPlaces(
      2,
      Decimal.ROUND_HALF_UP,
    ),
  };
}
