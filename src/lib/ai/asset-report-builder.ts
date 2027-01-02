/**
 * 통합 자산 AI 분석용 비식별 페이로드 빌더 (Phase G1-3).
 *
 * 기존 결정적 계산 서비스들을 그대로 재사용해 중복 계산을 방지하고,
 * 화이트리스트 DTO + 별칭 치환 + assertSanitizedPayload 3중 방어를 적용한다.
 */
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import Decimal from "decimal.js";
import { buildMonthlyComparison } from "@/lib/ai/monthly-comparison";

import {
  getDefaultAiCacheDir,
  readPreviousCachedAiReport,
} from "@/lib/ai/cache";
import {
  assertSanitizedPayload,
  cardTypeAliasPrefix,
  createAliasMap,
  estimatePromptTokens,
  liabilityTypeAliasPrefix,
  scanPayloadForViolations,
  toYearMonth,
  type SanitizeGuardContext,
} from "@/lib/ai/sanitize";
import type {
  AiReportType,
  SanitizedAccountSummary,
  SanitizedAssetReportPayload,
  SanitizedCardSummary,
  SanitizedCashflowSection,
  SanitizedHoldingItem,
  SanitizedLiabilityItem,
  SanitizedMonthlyCashflowPoint,
  SanitizedPortfolioSection,
  SanitizedPreviousReportSummary,
  SanitizedTaxSection,
} from "@/lib/ai/types";
import { toDecimal } from "@/lib/decimal";
import { BUDGET_EXCLUDED_CATEGORY_NAMES } from "@/lib/utils/ledger";
import { ServiceError } from "@/lib/service-error";
import { getKstDateString } from "@/lib/utils/kst-date";
import { getMonthlyBudgetPerformanceByBasis } from "@/lib/services/budgets";
import { aggregateAssets, getAccountTotalValue } from "@/lib/services/core";
import { getDashboardInsights } from "@/lib/services/dashboard-insights";
import {
  getDashboardCashflowComparison,
  getNetWorthDelta,
} from "@/lib/services/dashboard-overview";
import { computeDeficitResponseByBasis, getMonthlyDeficitResponse } from "@/lib/services/deficit-response";
import { getDriftReport } from "@/lib/services/drift-report";
import {
  aggregateMonthExpenseBreakdown,
  computeLinkedNetExpenseBreakdown,
  loadSettlementTransactionsForRange,
  prevCalendarMonth,
} from "@/lib/services/ledger-comparison";
import {
  getMonthlySurplusAllocation,
  summarizeCardBalances,
} from "@/lib/services/surplus-allocation";
import { getTargetAllocationSummary } from "@/lib/services/target-allocations";
import { getTaxCardTracker } from "@/lib/services/tax-card-tracker";
import { getTaxSavingSimulation } from "@/lib/services/tax-saving-simulator";
import { getYearEndChecklist } from "@/lib/services/year-end-checklist";
import {
  applySqliteDateRange,
  monthSqliteDateBounds,
} from "@/lib/sqlite-date-filter";
import {
  holdingCostBasis,
  holdingMarketValue,
  parseMetadata,
} from "@/lib/utils";

type DbClient = PrismaClient | Prisma.TransactionClient;

const RECENT_CASHFLOW_MONTHS = 6;
const TOP_CATEGORIES_PER_MONTH = 5;

function roundWon(value: Decimal.Value): string {
  return toDecimal(value).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toString();
}

function roundRate(value: Decimal.Value | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return toDecimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toString();
}

/** `metadata_json`에서 만기월 키만 안전하게 추출한다 (원문 JSON은 절대 노출하지 않음). */
function extractMaturityMonthFromMetadata(metadata: unknown): string | null {
  const parsed = parseMetadata(metadata);
  if (!parsed) {
    return null;
  }
  for (const key of ["maturity_date", "maturityDate", "만기일", "isa_maturity_date"]) {
    const raw = parsed[key];
    if (typeof raw === "string") {
      const ym = toYearMonth(raw);
      if (ym) {
        return ym;
      }
    }
  }
  return null;
}

async function aggregateMonthlyIncome(
  db: DbClient,
  year: number,
  month: number,
): Promise<Decimal> {
  const { from, to } = monthSqliteDateBounds(year, month);
  const agg = await db.ledgerTransaction.aggregate({
    where: await applySqliteDateRange({ type: "income" }, "ledger_transactions", from, to),
    _sum: { amount: true },
  });
  return toDecimal(agg._sum.amount);
}

async function buildRecentCashflowPoints(
  db: DbClient,
  year: number,
  month: number,
  count: number,
  linked: boolean,
): Promise<SanitizedMonthlyCashflowPoint[]> {
  const points: SanitizedMonthlyCashflowPoint[] = [];
  let cursor = { year, month };

  for (let i = 0; i < count; i += 1) {
    const { from, to } = monthSqliteDateBounds(cursor.year, cursor.month);
    const [income, breakdown, expenses] = await Promise.all([
      aggregateMonthlyIncome(db, cursor.year, cursor.month),
      linked ? reportTypeBreakdown(db, cursor.year, cursor.month) : aggregateMonthExpenseBreakdown(db, cursor.year, cursor.month),
      db.ledgerTransaction.findMany({
        where: await applySqliteDateRange(
          { type: "expense", exclude_from_stats: false },
          "ledger_transactions",
          from,
          to,
        ),
        select: {
          amount: true,
          category: {
            select: {
              name: true,
              parent: { select: { name: true } },
            },
          },
        },
      }),
    ]);

    const byParent = new Map<string, Decimal>();
    for (const tx of expenses) {
      const key = tx.category.parent?.name ?? tx.category.name;
      byParent.set(key, (byParent.get(key) ?? new Decimal(0)).plus(toDecimal(tx.amount)));
    }
    const categories = linked && "by_category" in breakdown
      ? breakdown.by_category.map((row) => [row.category_key, row.net_amount] as const)
      : Array.from(byParent.entries());
    const topCategories = categories
      .sort((a, b) => b[1].comparedTo(a[1]))
      .slice(0, TOP_CATEGORIES_PER_MONTH)
      .map(([category, amount]) => ({
        category,
        amount: roundWon(amount),
      }));

    points.push({
      year: cursor.year,
      month: cursor.month,
      income: roundWon(income),
      gross_expense: roundWon(breakdown.gross_expense),
      net_expense: roundWon(breakdown.net_expense),
      net_cashflow: roundWon(income.minus(breakdown.net_expense)),
      top_categories: topCategories,
    });

    cursor = prevCalendarMonth(cursor.year, cursor.month);
  }

  return points.reverse();
}

async function reportTypeBreakdown(db: DbClient, year: number, month: number) {
  const transactions = await loadSettlementTransactionsForRange(db, year, month, year, month);
  return computeLinkedNetExpenseBreakdown({ year, month, transactions });
}

async function monthlyDeficitByNet(db: DbClient, year: number, month: number, income: Decimal) {
  const start = new Date(Date.UTC(year, month - 4, 1));
  const [transactions, budgets, recurringItems, categories] = await Promise.all([
    loadSettlementTransactionsForRange(db, start.getUTCFullYear(), start.getUTCMonth() + 1, year, month),
    db.budget.findMany({ where: { year, month, category: { name: { notIn: [...BUDGET_EXCLUDED_CATEGORY_NAMES] } } }, include: { category: true } }),
    db.recurringItem.findMany({ where: { is_active: true, type: "expense" }, include: { category: { include: { parent: true } } } }),
    db.category.findMany({ where: { parent_id: null, type: "expense", is_active: true } }),
  ]);
  return computeDeficitResponseByBasis({
    year, month, income, basis: "net", transactions,
    budgets: budgets.length ? budgets.map((row) => ({ categoryKey: row.category.name, budget: toDecimal(row.amount) })) : null,
    categoryKeys: categories.map((category) => category.name),
    recurringItems: recurringItems.map((item) => ({
      id: item.id, name: item.merchant ?? item.memo ?? item.category.name,
      amount: toDecimal(item.amount), type: item.type, isActive: item.is_active,
      categoryName: item.category.name, parentCategoryName: item.category.parent?.name ?? null,
      frequency: item.frequency,
    })),
  });
}

export type BuildAssetReportOptions = {
  reportType: AiReportType;
  year?: number;
  month?: number;
  asOf?: Date;
  redactNames?: string[];
  /** Phase G5-2: 직전 캐시 리포트 요약(`prev_summary`) 포함 여부 (기본 true) */
  includePrevSummary?: boolean;
  /** 직전 캐시 조회 디렉터리 오버라이드 (미지정 시 AI_CACHE_DIR 또는 data/ai-cache) */
  cacheDir?: string;
};

export type BuiltAssetReportResult = {
  payload: SanitizedAssetReportPayload;
  estimated_tokens: number;
  guard_context_stats: {
    db_institutions: number;
    db_account_names: number;
    db_card_names: number;
    db_liability_names: number;
    db_card_last_fours: number;
  };
};

/**
 * DB에서 자산·가계부·포트폴리오·부채·카드·연말정산 집계를 읽어
 * 3중 비식별 가드를 통과한 페이로드를 생성한다.
 */
export async function buildSanitizedAssetReport(
  db: DbClient,
  options: BuildAssetReportOptions,
): Promise<BuiltAssetReportResult> {
  const asOf = options.asOf ?? new Date();
  const todayKst = getKstDateString(asOf);
  const year = options.year ?? Number(todayKst.slice(0, 4));
  const month = options.month ?? Number(todayKst.slice(5, 7));
  const reportType = options.reportType;

  // 1. 공통 기초 데이터 + 보안 가드용 DB 식별자 목록 조회
  const [totals, accounts, cards, liabilities] = await Promise.all([
    aggregateAssets(db),
    db.account.findMany({
      where: { is_active: true },
      include: { account_type: true, holdings: true },
      orderBy: [{ account_type: { sort_order: "asc" } }, { id: "asc" }],
    }),
    db.card.findMany({
      where: { is_active: true },
      include: { benefits: { where: { is_active: true }, orderBy: [{ sort_order: "asc" }, { id: "asc" }] } },
      orderBy: { id: "asc" },
    }),
    db.liability.findMany({
      where: { is_active: true },
      include: { installments: { where: { is_active: true }, orderBy: { id: "asc" } } },
      orderBy: { id: "asc" },
    }),
  ]);

  const accountAliases = createAliasMap(accounts, (a) => a.account_type.code);
  const cardAliases = createAliasMap(cards, (c) => cardTypeAliasPrefix(c.card_type));
  const liabilityAliases = createAliasMap(liabilities, (l) => liabilityTypeAliasPrefix(l.type));

  const guardContext: SanitizeGuardContext = {
    dbInstitutions: [
      ...accounts.map((a) => a.institution ?? ""),
      ...cards.map((c) => c.institution ?? ""),
      ...liabilities.map((l) => l.institution ?? ""),
    ].filter(Boolean),
    dbAccountNames: accounts.map((a) => a.name),
    dbCardNames: cards.map((c) => c.name),
    dbLiabilityNames: liabilities.map((l) => l.name),
    dbCardLastFours: cards.map((c) => c.last_four ?? "").filter(Boolean),
    redactNames: options.redactNames,
  };

  // 2. 계좌 요약 및 개요(overview)
  const totalAssets = totals.total_assets;
  const accountValueMap = new Map<number, Decimal>();
  const sanitizedAccounts: SanitizedAccountSummary[] = [];

  for (const account of accounts) {
    const value = await getAccountTotalValue(db, account);
    accountValueMap.set(account.id, value);
    const ratio = totalAssets.gt(0) ? value.div(totalAssets).times(100) : new Decimal(0);
    sanitizedAccounts.push({
      alias: accountAliases.get(account.id) ?? `${account.account_type.code} #0`,
      account_type_code: account.account_type.code,
      category: account.account_type.category,
      total_value: roundWon(value),
      cash_balance: roundWon(account.cash_balance),
      ratio_percent: roundRate(ratio) ?? "0",
    });
  }
  sanitizedAccounts.sort((a, b) => Number(b.ratio_percent) - Number(a.ratio_percent));

  const [monthIncome, monthBreakdown, netWorthDelta] = await Promise.all([
    aggregateMonthlyIncome(db, year, month),
    reportType === "monthly" ? reportTypeBreakdown(db, year, month) : aggregateMonthExpenseBreakdown(db, year, month),
    getNetWorthDelta(db, totals.net_worth, asOf),
  ]);

  const insights = await getDashboardInsights(db, {
    income: monthIncome,
    expense: monthBreakdown.net_expense,
    totalAssets,
    totalLiabilities: totals.total_liabilities,
    accountsSummary: accounts.map((a) => ({
      category: a.account_type.category,
      total_value: accountValueMap.get(a.id) ?? new Decimal(0),
    })),
    asOf,
  });

  const investmentRatio = totalAssets.gt(0)
    ? totals.investment_total.div(totalAssets).times(100)
    : new Decimal(0);
  const cashRatio = totalAssets.gt(0)
    ? totals.cash_total.div(totalAssets).times(100)
    : new Decimal(0);

  const payload: SanitizedAssetReportPayload = {
    schema_version: "1.0",
    report_type: reportType,
    period: {
      year,
      month,
      as_of_date: todayKst,
    },
    overview: {
      total_assets: roundWon(totalAssets),
      total_liabilities: roundWon(totals.total_liabilities),
      net_worth: roundWon(totals.net_worth),
      investment_total: roundWon(totals.investment_total),
      cash_total: roundWon(totals.cash_total),
      investment_ratio_percent: roundRate(investmentRatio) ?? "0",
      cash_ratio_percent: roundRate(cashRatio) ?? "0",
      debt_ratio_percent: roundRate(insights.debt_ratio),
      net_worth_delta_amount: netWorthDelta ? roundWon(netWorthDelta.change_amount) : null,
      net_worth_delta_rate: netWorthDelta ? roundRate(netWorthDelta.change_rate) : null,
    },
    accounts: sanitizedAccounts,
  };

  const includeCashflow = reportType === "monthly" || reportType === "weekly";
  const includePortfolio = reportType === "monthly" || reportType === "weekly" || reportType === "portfolio";
  const includeLiabilitiesAndCards = reportType === "monthly" || reportType === "weekly";
  const includeTax = reportType === "monthly" || reportType === "tax";

  // 3. 현금흐름·예산·잉여/적자 섹션
  if (includeCashflow) {
    const [comparison, surplus, deficit, budgetPerf, recentMonths, monthlyComparison] = await Promise.all([
      getDashboardCashflowComparison(db, year, month, monthIncome, monthBreakdown.net_expense),
      getMonthlySurplusAllocation(db, year, month, monthIncome, monthBreakdown.net_expense),
      reportType === "monthly" ? monthlyDeficitByNet(db, year, month, monthIncome) : getMonthlyDeficitResponse(db, year, month, monthIncome, monthBreakdown.net_expense),
      getMonthlyBudgetPerformanceByBasis(db, year, month, "net"),
      buildRecentCashflowPoints(
        db,
        year,
        month,
        reportType === "weekly" ? 3 : RECENT_CASHFLOW_MONTHS,
        reportType === "monthly",
      ),
      reportType === "monthly" ? buildMonthlyComparison(db, year, month, todayKst) : null,
    ]);

    const cardBalances = summarizeCardBalances(surplus.debts.items);

    if (reportType === "monthly") payload.monthly_comparison = monthlyComparison;
    const comparisonRate = (current: string, previous: string) => {
      const base = new Decimal(previous);
      return base.gt(0) ? new Decimal(current).minus(base).div(base).times(100) : null;
    };

    const cashflow: SanitizedCashflowSection = {
      year,
      month,
      income: roundWon(monthIncome),
      gross_expense: roundWon(monthBreakdown.gross_expense),
      net_expense: roundWon(monthBreakdown.net_expense),
      net_cashflow: roundWon(monthIncome.minus(monthBreakdown.net_expense)),
      prev_month_income_change_rate: reportType === "monthly" ? roundRate(monthlyComparison && comparisonRate(monthlyComparison.current_income, monthlyComparison.previous_income)) : roundRate(comparison.income_change_rate),
      prev_month_expense_change_rate: reportType === "monthly" ? roundRate(monthlyComparison && comparisonRate(monthlyComparison.current_expense, monthlyComparison.previous_expense)) : roundRate(comparison.expense_change_rate),
      savings_rate_percent: roundRate(insights.savings_rate),
      emergency_months: roundRate(insights.emergency_months),
      is_deficit: deficit.isDeficit,
      deficit: roundWon(deficit.deficit),
      surplus: roundWon(surplus.surplus),
      fixed_ratio_percent: roundRate(deficit.fixedExpense.fixedRatioPercent),
      // G0-1 확정: 구독 항목은 카테고리 월 합계와 건수만 포함 (개별 구독명 미포함)
      subscription_monthly_total: roundWon(deficit.subscriptions.monthlyTotal),
      subscription_count: deficit.subscriptions.items.length,
      budgets: budgetPerf.items.map((item) => ({
        category: item.category_name,
        budget: roundWon(item.budget),
        spent: roundWon(item.spent),
        usage_rate_percent: roundRate(item.usage_rate_percent),
        overrun: roundWon(item.overrun),
        is_overrun: item.is_overrun,
      })),
      top_increases: deficit.topIncreases.items.map((item) => ({
        category: item.categoryKey,
        current: roundWon(item.current),
        avg_3m: roundWon(item.avg3m),
        delta: roundWon(item.delta),
        change_rate_percent: roundRate(item.changeRatePercent),
        is_new: item.isNew,
      })),
      surplus_allocation: {
        emergency_allocated: roundWon(surplus.emergency.allocated),
        debts_allocated: roundWon(surplus.debts.allocated),
        card_balance_total: roundWon(cardBalances.total),
        card_balance_count: cardBalances.count,
        pension_allocated: roundWon(surplus.pension.allocated),
        isa_allocated: roundWon(surplus.isa.allocated),
        general_allocated: roundWon(surplus.general.allocated),
      },
      recent_months: recentMonths,
    };
    payload.cashflow = cashflow;
  }

  // 4. 포트폴리오·보유종목·드리프트 섹션 (G0-1: 종목코드/종목명 포함)
  if (includePortfolio) {
    const [targetSummary, driftReport] = await Promise.all([
      getTargetAllocationSummary(db),
      getDriftReport(db, year),
    ]);

    const holdings: SanitizedHoldingItem[] = [];
    for (const account of accounts) {
      const accountTotal = accountValueMap.get(account.id) ?? new Decimal(0);
      const accountAlias = accountAliases.get(account.id) ?? `${account.account_type.code} #0`;
      const accountMaturity = extractMaturityMonthFromMetadata(account.metadata_json);

      for (const h of account.holdings) {
        const marketValue = holdingMarketValue(h);
        const costBasis = holdingCostBasis(h);
        const profitLoss = marketValue.minus(costBasis);
        const profitRate = costBasis.gt(0) ? profitLoss.div(costBasis).times(100) : null;
        const weightInAccount = accountTotal.gt(0)
          ? marketValue.div(accountTotal).times(100)
          : null;

        holdings.push({
          account_alias: accountAlias,
          account_type_code: account.account_type.code,
          asset_class: h.asset_class,
          symbol: h.symbol,
          name: h.name,
          market_value: roundWon(marketValue),
          cost_basis: roundWon(costBasis),
          profit_loss: roundWon(profitLoss),
          profit_rate_percent: roundRate(profitRate),
          weight_in_account_percent: roundRate(weightInAccount),
          maturity_month: toYearMonth(h.maturity_date) ?? accountMaturity,
        });
      }
    }

    const portfolio: SanitizedPortfolioSection = {
      holdings_count: holdings.length,
      holdings,
      target_allocation_balanced:
        targetSummary && targetSummary.items.length > 0 ? targetSummary.is_balanced : null,
      target_allocation_total_percent:
        targetSummary && targetSummary.items.length > 0
          ? roundRate(targetSummary.total_weight_percent)
          : null,
      drift_total_value: roundWon(driftReport?.total_value ?? 0),
      out_of_band_count: driftReport?.out_of_band_count ?? 0,
      risk_breach_count: driftReport?.risk_breach_count ?? 0,
      drift_items: (driftReport?.items ?? []).map((item) => ({
        account_alias:
          accountAliases.get(item.account_id) ?? `${item.account_type_code} #0`,
        account_type_code: item.account_type_code,
        target_weight_percent: roundRate(item.target_weight_percent) ?? "0",
        tolerance_band_percent: roundRate(item.tolerance_band_percent) ?? "0",
        current_weight_percent: roundRate(item.current_weight_percent),
        drift_pp: roundRate(item.drift_pp),
        is_out_of_band: item.is_out_of_band,
        risky_ratio_percent: roundRate(item.risky_ratio_percent),
        risk_breach_70: item.risk_breach_70,
        limit_remaining:
          item.limit_remaining !== null ? roundWon(item.limit_remaining) : null,
        isa_maturity_month: toYearMonth(item.isa_maturity_date),
      })),
    };
    payload.portfolio = portfolio;
  }

  // 5. 부채·할부 & 카드·혜택 섹션 (금융사·카드명·끝4자리·메모 제외)
  if (includeLiabilitiesAndCards) {
    const sanitizedLiabilities: SanitizedLiabilityItem[] = liabilities.map((l) => ({
      alias: liabilityAliases.get(l.id) ?? `${liabilityTypeAliasPrefix(l.type)} #0`,
      type: l.type,
      current_balance: roundWon(l.current_balance),
      interest_rate_percent: roundRate(l.interest_rate),
      active_installments: l.installments.map((inst) => ({
        remaining_amount: roundWon(inst.remaining_amount),
        remaining_months: inst.remaining_months,
        total_months: inst.total_months,
      })),
    }));
    payload.liabilities = sanitizedLiabilities;

    const { from, to } = monthSqliteDateBounds(year, month);
    const cardExpenseGroups = await db.ledgerTransaction.groupBy({
      by: ["card_id"],
      where: await applySqliteDateRange(
        { type: "expense", exclude_from_stats: false, card_id: { not: null } },
        "ledger_transactions",
        from,
        to,
      ),
      _sum: { amount: true },
    });
    const spentByCardId = new Map<number, Decimal>();
    for (const row of cardExpenseGroups) {
      if (row.card_id !== null) {
        spentByCardId.set(row.card_id, toDecimal(row._sum.amount));
      }
    }

    const sanitizedCards: SanitizedCardSummary[] = cards.map((c) => ({
      alias: cardAliases.get(c.id) ?? `${cardTypeAliasPrefix(c.card_type)} #0`,
      card_type: c.card_type,
      month_spent: roundWon(spentByCardId.get(c.id) ?? new Decimal(0)),
      benefits: c.benefits.map((b) => ({
        category: b.category,
        benefit_type: b.benefit_type,
        rate_or_amount: b.rate_or_amount,
        monthly_limit: b.monthly_limit,
        min_spending: b.min_spending,
      })),
    }));
    payload.cards = sanitizedCards;
  }

  // 6. 연말정산·절세 섹션 (G0-1: 총급여 원값 그대로 포함; 기준표 미존재 연도는 안전 생략)
  if (includeTax) {
    try {
      const [tracker, simulation, checklist] = await Promise.all([
        getTaxCardTracker(db, year),
        getTaxSavingSimulation(db, { year }),
        getYearEndChecklist(db, { year, month }),
      ]);

      const tax: SanitizedTaxSection = {
        year,
        total_salary: tracker.total_salary,
        child_count: tracker.child_count,
        threshold_amount: tracker.total_salary !== null ? roundWon(tracker.threshold) : null,
        total_eligible_spending: roundWon(tracker.eligible_total),
        remaining_to_threshold:
          tracker.scenario.remaining_to_threshold !== null
            ? roundWon(tracker.scenario.remaining_to_threshold)
            : null,
        expected_deduction:
          tracker.total_salary !== null ? roundWon(tracker.expected_deduction) : null,
        unmapped_count: tracker.unmapped_count,
        unmapped_total: roundWon(tracker.unmapped_total),
        scenario_phase: tracker.scenario.phase,
        recommended_payment: tracker.scenario.recommended_payment,
        estimated_total_saving:
          simulation.totalSaving !== null ? roundWon(simulation.totalSaving) : null,
        pension_contributed_so_far: roundWon(simulation.pensionContributedSoFar),
        irp_contributed_so_far: roundWon(simulation.irpContributedSoFar),
        productive_isa_contributed_so_far: roundWon(simulation.productiveIsaContributedSoFar),
        year_end_checklist: checklist.items.map((item) => ({
          code: item.code,
          severity: item.severity,
          title: item.title,
          remaining: item.remaining !== null ? roundWon(item.remaining) : null,
        })),
      };
      payload.tax = tax;
    } catch (error) {
      // 해당 연도 세법 기준표가 없는 경우(404)에는 tax 섹션만 생략한다.
      if (!(error instanceof ServiceError && error.statusCode === 404)) {
        throw error;
      }
    }
  }

  // 6.5. 직전 캐시 리포트 요약(prev_summary) 연동 (Phase G5-2)
  // 직전 캐시에서 핵심 요약·권장사항만 추출하고 비식별 재검증을 통과한 경우에만 포함한다.
  if (options.includePrevSummary !== false) {
    const resolvedCacheDir =
      options.cacheDir ?? (process.env.AI_CACHE_DIR?.trim() || getDefaultAiCacheDir());
    const prevCached = readPreviousCachedAiReport({
      reportType,
      year,
      month,
      asOfDate: todayKst,
      cacheDir: resolvedCacheDir,
    });
    if (prevCached) {
      const candidatePrevSummary: SanitizedPreviousReportSummary = {
        period_key: prevCached.period_key,
        headline: prevCached.report.headline,
        health_signals: prevCached.report.health_signals.map((s) => ({
          domain: s.domain,
          status: s.status,
          summary: s.summary,
        })),
        action_items: prevCached.report.action_items.map((item) => ({
          priority: item.priority,
          category: item.category,
          title: item.title,
        })),
      };
      // 과거 캐시 파일에 금지 항목이 오염되어 있으면 안전하게 제외한다(Fail-Closed).
      const prevViolations = scanPayloadForViolations(candidatePrevSummary, guardContext);
      if (prevViolations.length === 0) {
        payload.prev_summary = candidatePrevSummary;
      }
    }
  }

  // 7. 최종 3중 비식별 가드 실행 (위반 1건이라도 있으면 즉시 예외 발생)
  assertSanitizedPayload(payload, guardContext);

  return {
    payload,
    estimated_tokens: estimatePromptTokens(payload),
    guard_context_stats: {
      db_institutions: guardContext.dbInstitutions?.length ?? 0,
      db_account_names: guardContext.dbAccountNames?.length ?? 0,
      db_card_names: guardContext.dbCardNames?.length ?? 0,
      db_liability_names: guardContext.dbLiabilityNames?.length ?? 0,
      db_card_last_fours: guardContext.dbCardLastFours?.length ?? 0,
    },
  };
}
