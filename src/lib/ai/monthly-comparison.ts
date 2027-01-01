import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import Decimal from "decimal.js";
import { toDecimal } from "@/lib/decimal";
import { computeLinkedNetExpenseBreakdown, indexLinkedSettlements, loadSettlementTransactionsForRange, prevCalendarMonth } from "@/lib/services/ledger-comparison";
import { applySqliteDateRange } from "@/lib/sqlite-date-filter";

type DbClient = PrismaClient | Prisma.TransactionClient;

export type MonthlyComparison = {
  current_start: string;
  current_end: string;
  previous_start: string;
  previous_end: string;
  current_income: string;
  previous_income: string;
  current_expense: string;
  previous_expense: string;
};

/** 원거래의 날짜로 비교 구간을 제한하고 연결된 정산은 가계부와 같은 기준으로 귀속한다. */
export async function buildMonthlyComparison(db: DbClient, year: number, month: number, asOfDate: string): Promise<MonthlyComparison | null> {
  const monthKey = `${year}-${String(month).padStart(2, "0")}`;
  if (monthKey > asOfDate.slice(0, 7)) return null;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = monthKey === asOfDate.slice(0, 7) ? Number(asOfDate.slice(8, 10)) : lastDay;
  const previous = prevCalendarMonth(year, month);
  const previousLastDay = new Date(Date.UTC(previous.year, previous.month, 0)).getUTCDate();
  const previousDay = monthKey < asOfDate.slice(0, 7) ? previousLastDay : Math.min(day, previousLastDay);
  const date = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const currentStart = date(year, month, 1);
  const currentEnd = date(year, month, day);
  const previousStart = date(previous.year, previous.month, 1);
  const previousEnd = date(previous.year, previous.month, previousDay);
  const transactions = await loadSettlementTransactionsForRange(db, previous.year, previous.month, year, month);
  const index = indexLinkedSettlements(transactions);
  const expense = (y: number, m: number, end: string) => {
    const limited = index.transactions.filter((tx) => {
      const dateKey = typeof tx.transaction_date === "string" ? tx.transaction_date.slice(0, 10) : tx.transaction_date.toISOString().slice(0, 10);
      return dateKey <= end;
    });
    return computeLinkedNetExpenseBreakdown({ year: y, month: m, index: { ...index, transactions: limited } }).net_expense;
  };
  const income = async (start: string, end: string) => {
    const result = await db.ledgerTransaction.aggregate({
      where: await applySqliteDateRange({ type: "income" }, "ledger_transactions", `${start}T00:00:00.000Z`, `${end}T23:59:59.999Z`, db),
      _sum: { amount: true },
    });
    return toDecimal(result._sum.amount);
  };
  const [currentIncome, previousIncome] = await Promise.all([income(currentStart, currentEnd), income(previousStart, previousEnd)]);
  const won = (value: Decimal) => value.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toString();
  return {
    current_start: currentStart, current_end: currentEnd,
    previous_start: previousStart, previous_end: previousEnd,
    current_income: won(currentIncome), previous_income: won(previousIncome),
    current_expense: won(expense(year, month, currentEnd)),
    previous_expense: won(expense(previous.year, previous.month, previousEnd)),
  };
}
