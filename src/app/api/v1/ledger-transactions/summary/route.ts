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
  computeLinkedNetExpenseBreakdown,
  getCashflowMonthComparison,
  indexLinkedSettlements,
  loadSettlementTransactionsForRange,
  parseExpenseBasis,
} from "@/lib/services/ledger-comparison";
import {
  computeDeficitResponseByBasis,
  DEFICIT_COMPARE_MONTHS,
} from "@/lib/services/deficit-response";
import { getMonthlySurplusAllocation } from "@/lib/services/surplus-allocation";
import { BUDGET_EXCLUDED_CATEGORY_NAMES } from "@/lib/utils/ledger";

function shiftCalendarMonth(year: number, month: number, delta: number) {
  const date = new Date(year, month - 1 + delta, 1);
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
}

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const year = parseRequiredQueryInt(params.get("year"), "year");
    const month = parseRequiredQueryInt(params.get("month"), "month");
    const groupBy = params.get("group_by") ?? "category";
    const basis = parseExpenseBasis(params.get("basis"));
    const { from, to } = monthSqliteDateBounds(year, month);

    const incomeAgg = await prisma.ledgerTransaction.aggregate({
      where: await applySqliteDateRange({ type: "income" }, "ledger_transactions", from, to),
      _sum: { amount: true },
    });
    // 당월 실제 출금/입금된 반환예정·반환입금 총액(기존 호환 필드)과
    // 원거래 연결(G1/G2)·미연결 fallback(G3) 실소비를 함께 산출한다.
    const rawMonthBreakdown = await aggregateMonthExpenseBreakdown(prisma, year, month);
    const rangeStart = shiftCalendarMonth(year, month, -DEFICIT_COMPARE_MONTHS);
    const settlementTxs = await loadSettlementTransactionsForRange(
      prisma,
      rangeStart.year,
      rangeStart.month,
      year,
      month,
    );
    const settlementIndex = indexLinkedSettlements(settlementTxs);
    const linkedBreakdown = computeLinkedNetExpenseBreakdown({
      year,
      month,
      index: settlementIndex,
    });

    const incomeTotal = toDecimal(incomeAgg._sum.amount);
    const expenseTotal = linkedBreakdown.gross_expense;

    const parents = await prisma.category.findMany({
      where: { parent_id: null, type: "expense", is_active: true },
      orderBy: [{ sort_order: "asc" }, { id: "asc" }],
    });
    const linkedByCategoryMap = new Map(
      linkedBreakdown.by_category.map((row) => [row.category_key, row]),
    );

    const byCategory = [];
    const byCategoryNet = [];
    if (groupBy === "category") {
      for (const parent of parents) {
        const entry = linkedByCategoryMap.get(parent.name);
        const grossAmount = entry?.gross_amount ?? new Decimal(0);
        const grossRatio = expenseTotal.gt(0)
          ? grossAmount.div(expenseTotal).times(100)
          : new Decimal(0);
        byCategory.push({
          category_id: parent.id,
          category_name: parent.name,
          parent_name: null,
          amount: grossAmount,
          ratio: grossRatio.toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
        });

        byCategoryNet.push({
          category_id: parent.id,
          category_name: parent.name,
          parent_name: null,
          amount: entry?.net_amount ?? new Decimal(0),
          ratio: entry?.net_ratio ?? new Decimal(0),
        });
      }
    }

    const cardGroups = await prisma.ledgerTransaction.groupBy({
      by: ["card_id"],
      where: await applySqliteDateRange(
        {
          type: "expense",
          exclude_from_stats: false,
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
      linkedBreakdown.net_expense,
    );

    const [budgetRows, recurringItems] = await Promise.all([
      prisma.budget.findMany({
        where: {
          year,
          month,
          category: { name: { notIn: [...BUDGET_EXCLUDED_CATEGORY_NAMES] } },
        },
        include: { category: true },
      }),
      prisma.recurringItem.findMany({
        where: { is_active: true, type: "expense" },
        include: { category: { include: { parent: true } } },
      }),
    ]);

    const deficitResponse = computeDeficitResponseByBasis({
      year,
      month,
      basis,
      income: incomeTotal,
      budgets:
        budgetRows.length > 0
          ? budgetRows.map((row) => ({
              categoryKey: row.category.name,
              budget: toDecimal(row.amount),
            }))
          : null,
      categoryKeys: parents.map((parent) => parent.name),
      index: settlementIndex,
      currentBreakdown: linkedBreakdown,
      recurringItems: recurringItems.map((item) => ({
        id: item.id,
        name: item.merchant ?? item.memo ?? item.category.name,
        amount: toDecimal(item.amount),
        type: item.type,
        isActive: item.is_active,
        categoryName: item.category.name,
        parentCategoryName: item.category.parent?.name ?? null,
        frequency: item.frequency,
      })),
    });

    return jsonOk({
      period: { year, month },
      basis,
      total_income: incomeTotal,
      total_expense: expenseTotal,
      reimbursement_out_total: rawMonthBreakdown.reimbursement_out_total,
      reimbursement_in_total: rawMonthBreakdown.reimbursement_in_total,
      linked_reimbursement_in_total: linkedBreakdown.linked_reimbursement_in_total,
      linked_out_repaid_total: linkedBreakdown.linked_out_repaid_total,
      unlinked_reimbursement_offset: linkedBreakdown.unlinked_reimbursement_offset,
      unallocated_reimbursement_offset: linkedBreakdown.unallocated_reimbursement_offset,
      net_expense: linkedBreakdown.net_expense,
      net_cashflow: incomeTotal.minus(expenseTotal),
      net_expense_cashflow: incomeTotal.minus(linkedBreakdown.net_expense),
      by_category: byCategory,
      by_category_net: byCategoryNet,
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
            is_card_balance: item.isCardBalance,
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
      deficit_response: {
        is_deficit: deficitResponse.isDeficit,
        deficit: deficitResponse.deficit,
        skipped_reason: deficitResponse.skippedReason,
        budget_overruns: {
          items: deficitResponse.budgetOverruns.items.map((item) => ({
            category_key: item.categoryKey,
            budget: item.budget,
            spent: item.spent,
            overrun: item.overrun,
            usage_rate_percent: item.usageRatePercent,
          })),
          skipped_invalid_count: deficitResponse.budgetOverruns.skippedInvalidCount,
          skipped_reason: deficitResponse.budgetOverruns.skippedReason,
        },
        top_increases: {
          top_n: deficitResponse.topIncreases.topN,
          items: deficitResponse.topIncreases.items.map((item) => ({
            category_key: item.categoryKey,
            current: item.current,
            avg_3m: item.avg3m,
            delta: item.delta,
            change_rate_percent: item.changeRatePercent,
            is_new: item.isNew,
          })),
        },
        fixed_expense: {
          fixed_total: deficitResponse.fixedExpense.fixedTotal,
          variable_total: deficitResponse.fixedExpense.variableTotal,
          gross_expense_total: deficitResponse.fixedExpense.grossExpenseTotal,
          fixed_ratio_percent: deficitResponse.fixedExpense.fixedRatioPercent,
        },
        subscriptions: {
          items: deficitResponse.subscriptions.items.map((item) => ({
            id: item.id,
            name: item.name,
            amount: item.amount,
            frequency: item.frequency,
            monthly_amount: item.monthlyAmount,
            is_annualized: item.isAnnualized,
          })),
          monthly_total: deficitResponse.subscriptions.monthlyTotal,
          skipped_unsupported_count:
            deficitResponse.subscriptions.skippedUnsupportedCount,
        },
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
