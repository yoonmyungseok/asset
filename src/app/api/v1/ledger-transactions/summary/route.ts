import type { NextRequest } from "next/server";
import Decimal from "decimal.js";

import {
  handleRouteError,
  jsonOk,
  parseRequiredQueryInt,
} from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import {
  applySqliteDateRange,
  monthSqliteDateBounds,
} from "@/lib/sqlite-date-filter";
import { toDecimal } from "@/lib/decimal";
import {
  aggregateMonthExpenseBreakdown,
  getCashflowMonthComparison,
} from "@/lib/services/ledger-comparison";
import { getCategoryDescendantIds } from "@/lib/services/core";
import { getMonthlySurplusAllocation } from "@/lib/services/surplus-allocation";

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const year = parseRequiredQueryInt(params.get("year"), "year");
    const month = parseRequiredQueryInt(params.get("month"), "month");
    const groupBy = params.get("group_by") ?? "category";
    const { from, to } = monthSqliteDateBounds(year, month);

    const incomeAgg = await prisma.ledgerTransaction.aggregate({
      where: await applySqliteDateRange({ type: "income" }, "ledger_transactions", from, to),
      _sum: { amount: true },
    });
    const expenseBreakdown = await aggregateMonthExpenseBreakdown(prisma, year, month);

    const incomeTotal = toDecimal(incomeAgg._sum.amount);
    const expenseTotal = expenseBreakdown.gross_expense;

    const byCategory = [];
    if (groupBy === "category") {
      const parents = await prisma.category.findMany({
        where: { parent_id: null, type: "expense", is_active: true },
      });

      for (const parent of parents) {
        const ids = await getCategoryDescendantIds(prisma, parent.id);
        const amountAgg = await prisma.ledgerTransaction.aggregate({
          where: await applySqliteDateRange(
            {
              type: "expense",
              category_id: { in: ids },
            },
            "ledger_transactions",
            from,
            to,
          ),
          _sum: { amount: true },
        });
        const amount = toDecimal(amountAgg._sum.amount);
        const ratio = expenseTotal.gt(0)
          ? amount.div(expenseTotal).times(100)
          : new Decimal(0);

        byCategory.push({
          category_id: parent.id,
          category_name: parent.name,
          parent_name: null,
          amount,
          ratio: ratio.toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
        });
      }
    }

    const cardGroups = await prisma.ledgerTransaction.groupBy({
      by: ["card_id"],
      where: await applySqliteDateRange(
        {
          type: "expense",
          card_id: { not: null },
        },
        "ledger_transactions",
        from,
        to,
      ),
      _sum: { amount: true },
    });

    const cardIds = cardGroups
      .map((row) => row.card_id)
      .filter((id): id is number => id != null);
    const cards = cardIds.length
      ? await prisma.card.findMany({ where: { id: { in: cardIds } } })
      : [];
    const cardsById = new Map(cards.map((card) => [card.id, card]));

    const byCard = cardGroups
      .filter((row) => row.card_id != null)
      .map((row) => {
        const card = cardsById.get(row.card_id!);
        if (!card) {
          return null;
        }
        const amount = toDecimal(row._sum.amount);
        const ratio = expenseTotal.gt(0)
          ? amount.div(expenseTotal).times(100)
          : new Decimal(0);
        return {
          card_id: card.id,
          card_name: card.name,
          card_type: card.card_type,
          institution: card.institution,
          last_four: card.last_four,
          amount,
          ratio: ratio.toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item != null)
      .sort((a, b) => b.amount.comparedTo(a.amount));

    const monthComparison = await getCashflowMonthComparison(
      prisma,
      year,
      month,
      incomeTotal,
      expenseTotal,
    );

    const surplusAllocation = await getMonthlySurplusAllocation(
      prisma,
      year,
      month,
      incomeTotal,
      expenseBreakdown.net_expense,
    );

    return jsonOk({
      period: { year, month },
      total_income: incomeTotal,
      total_expense: expenseTotal,
      reimbursement_out_total: expenseBreakdown.reimbursement_out_total,
      reimbursement_in_total: expenseBreakdown.reimbursement_in_total,
      net_expense: expenseBreakdown.net_expense,
      net_cashflow: incomeTotal.minus(expenseTotal),
      by_category: byCategory,
      by_card: byCard,
      comparison: {
        prev_month_expense: monthComparison.prev_month_expense,
        expense_change_rate: monthComparison.expense_change_rate,
      },
      surplus_allocation: {
        surplus: surplusAllocation.surplus,
        emergency_target_months: surplusAllocation.emergency_target_months,
        high_interest_rate_threshold: surplusAllocation.high_interest_rate_threshold,
        emergency_fund: surplusAllocation.emergency_fund,
        avg_monthly_expense: surplusAllocation.avg_monthly_expense.toDecimalPlaces(
          2,
          Decimal.ROUND_HALF_UP,
        ),
        emergency: {
          target: surplusAllocation.emergency.target.toDecimalPlaces(
            2,
            Decimal.ROUND_HALF_UP,
          ),
          shortfall: surplusAllocation.emergency.shortfall.toDecimalPlaces(
            2,
            Decimal.ROUND_HALF_UP,
          ),
          allocated: surplusAllocation.emergency.allocated,
          skipped_reason: surplusAllocation.emergency.skippedReason,
        },
        debts: {
          allocated: surplusAllocation.debts.allocated,
          items: surplusAllocation.debts.items.map((item) => ({
            key: item.key,
            balance: item.balance,
            annual_rate_percent: item.annualRatePercent,
            allocated: item.allocated,
            skipped_reason: item.skippedReason,
          })),
        },
        pension: {
          remaining: surplusAllocation.pension.remaining,
          allocated: surplusAllocation.pension.allocated,
          skipped_reason: surplusAllocation.pension.skippedReason,
        },
        isa: {
          remaining: surplusAllocation.isa.remaining,
          allocated: surplusAllocation.isa.allocated,
          skipped_reason: surplusAllocation.isa.skippedReason,
        },
        general: {
          allocated: surplusAllocation.general.allocated,
        },
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
