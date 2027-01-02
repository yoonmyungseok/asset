import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import Decimal from "decimal.js";

import { toDecimal } from "@/lib/decimal";
import { getCategoryDescendantIds } from "@/lib/services/core";
import { getDeficitBudgetInputs } from "@/lib/services/budgets";
import {
  computeLinkedNetExpenseBreakdown,
  indexLinkedSettlements,
  type LinkedNetExpenseBreakdown,
  type LinkedSettlementIndex,
  type SettlementLedgerTransactionInput,
} from "@/lib/services/ledger-comparison";
import {
  applySqliteDateRange,
  monthSqliteDateBounds,
} from "@/lib/sqlite-date-filter";

type DbClient = PrismaClient | Prisma.TransactionClient;

function shiftMonth(year: number, month: number, delta: number) {
  const date = new Date(year, month - 1 + delta, 1);
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
}

async function sumExpense(
  db: DbClient,
  year: number,
  month: number,
  extra: Prisma.LedgerTransactionWhereInput,
): Promise<Decimal> {
  const { from, to } = monthSqliteDateBounds(year, month);
  const agg = await db.ledgerTransaction.aggregate({
    where: await applySqliteDateRange(
      { type: "expense", exclude_from_stats: false, ...extra },
      "ledger_transactions",
      from,
      to,
    ),
    _sum: { amount: true },
  });
  return toDecimal(agg._sum.amount);
}

/** 3개월 평균 대비 증가 상위 기본 노출 개수 (M3-4 결정사항) */
export const DEFICIT_TOP_INCREASE_LIMIT = 3;

/** 증가율 비교 기준 개월 수 (당월 제외 직전 3개월) */
export const DEFICIT_COMPARE_MONTHS = 3;

/** 구독 판별 기본 카테고리 경로 (M3-4 결정사항: 문화/구독) */
export const SUBSCRIPTION_PARENT_CATEGORY = "문화";
export const SUBSCRIPTION_CATEGORY_NAME = "구독";

export type DeficitBudgetInput = {
  /** 부모 카테고리 키 */
  categoryKey: string;
  /** 월 예산 금액 */
  budget: Decimal;
  /** 당월 결제 총액 기준 지출 */
  spent: Decimal;
};

export type DeficitCategoryComparisonInput = {
  /** 부모 카테고리 키 */
  categoryKey: string;
  /** 당월 지출 (결제 총액 기준) */
  current: Decimal;
  /** 당월 제외 직전 3개월 지출 합계 */
  prev3MonthsTotal: Decimal;
};

export type DeficitSubscriptionInput = {
  id: string | number;
  name: string;
  amount: Decimal;
  type: string;
  isActive: boolean;
  categoryName: string;
  parentCategoryName: string | null;
  frequency: string;
};

export type DeficitResponseInput = {
  /** 월 총수입 */
  income: Decimal;
  /** M3-2 실소비 (`computeNetExpenseBreakdown`의 `net_expense`) */
  netExpense: Decimal;
  /** 카테고리별 예산 대비 지출 목록. null이면 예산 데이터 없음(M3-1 미연결 등) */
  budgets: DeficitBudgetInput[] | null;
  /** 부모 카테고리별 당월·직전 3개월 합계 목록 */
  categoryComparisons: DeficitCategoryComparisonInput[];
  /** 당월 고정비(`is_fixed = true`, `type = expense`) 합계 */
  fixedExpense: Decimal;
  /** 당월 변동비(`is_fixed = false`, `type = expense`) 합계 */
  variableExpense: Decimal;
  /** 정기 항목 목록 (활성 expense 중 구독 카테고리만 내부 필터링) */
  recurringItems: DeficitSubscriptionInput[];
  /** 증가 상위 추출 개수 (기본값: DEFICIT_TOP_INCREASE_LIMIT = 3) */
  topN?: number;
};

export type DeficitBudgetOverrunItem = {
  categoryKey: string;
  budget: Decimal;
  spent: Decimal;
  overrun: Decimal;
  usageRatePercent: Decimal;
};

export type DeficitCategoryIncreaseItem = {
  categoryKey: string;
  current: Decimal;
  avg3m: Decimal;
  delta: Decimal;
  /** 직전 3개월 평균이 0원이면 0으로 나누기를 피해 null 반환 */
  changeRatePercent: Decimal | null;
  /** 직전 3개월 평균 0원이고 당월 지출이 있는 신규 지출 여부 */
  isNew: boolean;
};

export type DeficitSubscriptionItem = {
  id: string | number;
  name: string;
  amount: Decimal;
  frequency: string;
  monthlyAmount: Decimal;
  isAnnualized: boolean;
};

export type DeficitResponse = {
  isDeficit: boolean;
  /** 적자 금액 = max(0, netExpense − income) */
  deficit: Decimal;
  skippedReason: "NO_DEFICIT" | null;
  budgetOverruns: {
    items: DeficitBudgetOverrunItem[];
    skippedInvalidCount: number;
    skippedReason: "NO_DATA" | "NO_VALID_BUDGET" | "NO_OVERRUN" | null;
  };
  topIncreases: {
    topN: number;
    items: DeficitCategoryIncreaseItem[];
  };
  fixedExpense: {
    fixedTotal: Decimal;
    variableTotal: Decimal;
    grossExpenseTotal: Decimal;
    fixedRatioPercent: Decimal | null;
  };
  subscriptions: {
    items: DeficitSubscriptionItem[];
    monthlyTotal: Decimal;
    skippedUnsupportedCount: number;
  };
};

function isSubscriptionCategory(
  categoryName: string,
  parentCategoryName: string | null,
): boolean {
  if (categoryName !== SUBSCRIPTION_CATEGORY_NAME) {
    return false;
  }
  // 다른 부모 아래의 동명 잎("구독") 오분류를 막기 위해 문화/구독 또는 최상위 구독만 허용한다.
  return (
    parentCategoryName === null ||
    parentCategoryName === SUBSCRIPTION_PARENT_CATEGORY
  );
}

/**
 * 월 적자 대응 추천 근거를 순수 함수로 산출한다.
 * - 적자 판정은 M3-2·M3-3과 동일하게 실소비(`income − netExpense < 0`) 기준을 사용한다.
 * - 원거래 연결 FK가 없는 현행 스키마 기준이므로 예산 초과·3개월 평균 대비·고정비 비중은
 *   결제 총액(`type = expense`) 기준을 전제로 한다.
 * - 흑자·균형인 달에도 현재 근거 수치는 그대로 계산하고 `skippedReason: "NO_DEFICIT"`으로 구분한다.
 * - 입력 배열은 원본을 변형하지 않고 복사 후 정렬한다.
 */
export function computeDeficitResponse(
  input: DeficitResponseInput,
): DeficitResponse {
  const deficit = Decimal.max(0, input.netExpense.minus(input.income));
  const isDeficit = deficit.gt(0);

  // 1. 예산 초과 항목
  let budgetItems: DeficitBudgetOverrunItem[] = [];
  let skippedInvalidCount = 0;
  let budgetSkippedReason: "NO_DATA" | "NO_VALID_BUDGET" | "NO_OVERRUN" | null =
    null;

  if (input.budgets === null || input.budgets.length === 0) {
    budgetSkippedReason = "NO_DATA";
  } else {
    let validBudgetCount = 0;
    const overruns: DeficitBudgetOverrunItem[] = [];

    for (const row of input.budgets) {
      if (row.budget.lte(0)) {
        skippedInvalidCount += 1;
        continue;
      }
      validBudgetCount += 1;
      const spent = Decimal.max(0, row.spent);
      if (spent.lte(row.budget)) {
        continue;
      }
      const overrun = spent.minus(row.budget);
      const usageRatePercent = spent
        .div(row.budget)
        .times(100)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      overruns.push({
        categoryKey: row.categoryKey,
        budget: row.budget,
        spent,
        overrun,
        usageRatePercent,
      });
    }

    overruns.sort((a, b) => {
      const byOverrun = b.overrun.comparedTo(a.overrun);
      if (byOverrun !== 0) {
        return byOverrun;
      }
      const byUsage = b.usageRatePercent.comparedTo(a.usageRatePercent);
      if (byUsage !== 0) {
        return byUsage;
      }
      return a.categoryKey.localeCompare(b.categoryKey, "ko");
    });

    budgetItems = overruns;
    if (validBudgetCount === 0) {
      budgetSkippedReason = "NO_VALID_BUDGET";
    } else if (budgetItems.length === 0) {
      budgetSkippedReason = "NO_OVERRUN";
    }
  }

  // 2. 직전 3개월 평균 대비 증가 상위 N개
  const topN = Math.max(0, Math.floor(input.topN ?? DEFICIT_TOP_INCREASE_LIMIT));
  const increases: DeficitCategoryIncreaseItem[] = [];

  for (const row of input.categoryComparisons) {
    const current = Decimal.max(0, row.current);
    const avg3m = Decimal.max(0, row.prev3MonthsTotal)
      .div(DEFICIT_COMPARE_MONTHS)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const delta = current.minus(avg3m);
    if (delta.lte(0)) {
      continue;
    }
    const isNew = avg3m.isZero() && current.gt(0);
    const changeRatePercent = isNew
      ? null
      : delta.div(avg3m).times(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    increases.push({
      categoryKey: row.categoryKey,
      current,
      avg3m,
      delta,
      changeRatePercent,
      isNew,
    });
  }

  increases.sort((a, b) => {
    const byDelta = b.delta.comparedTo(a.delta);
    if (byDelta !== 0) {
      return byDelta;
    }
    return a.categoryKey.localeCompare(b.categoryKey, "ko");
  });

  // 3. 고정비 비중 (음수 방어 후 불변식 fixedTotal + variableTotal === grossExpenseTotal 보장)
  const fixedTotal = Decimal.max(0, input.fixedExpense);
  const variableTotal = Decimal.max(0, input.variableExpense);
  const grossExpenseTotal = fixedTotal.plus(variableTotal);
  const fixedRatioPercent = grossExpenseTotal.lte(0)
    ? null
    : fixedTotal
        .div(grossExpenseTotal)
        .times(100)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  // 4. 구독 목록 (활성 RecurringItem 기준)
  const subscriptionItems: DeficitSubscriptionItem[] = [];
  let skippedUnsupportedCount = 0;
  let monthlyTotal = new Decimal(0);

  for (const item of input.recurringItems) {
    if (!item.isActive || item.type !== "expense") {
      continue;
    }
    if (!isSubscriptionCategory(item.categoryName, item.parentCategoryName)) {
      continue;
    }
    if (item.amount.lte(0)) {
      continue;
    }

    let monthlyAmount: Decimal;
    let isAnnualized = false;
    if (item.frequency === "monthly") {
      monthlyAmount = item.amount;
    } else if (item.frequency === "yearly") {
      monthlyAmount = item.amount
        .div(12)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      isAnnualized = true;
    } else {
      skippedUnsupportedCount += 1;
      continue;
    }

    monthlyTotal = monthlyTotal.plus(monthlyAmount);
    subscriptionItems.push({
      id: item.id,
      name: item.name,
      amount: item.amount,
      frequency: item.frequency,
      monthlyAmount,
      isAnnualized,
    });
  }

  subscriptionItems.sort((a, b) => {
    const byAmount = b.monthlyAmount.comparedTo(a.monthlyAmount);
    if (byAmount !== 0) {
      return byAmount;
    }
    const byName = a.name.localeCompare(b.name, "ko");
    if (byName !== 0) {
      return byName;
    }
    return String(a.id).localeCompare(String(b.id));
  });

  return {
    isDeficit,
    deficit,
    skippedReason: isDeficit ? null : "NO_DEFICIT",
    budgetOverruns: {
      items: budgetItems,
      skippedInvalidCount,
      skippedReason: budgetSkippedReason,
    },
    topIncreases: {
      topN,
      items: increases.slice(0, topN),
    },
    fixedExpense: {
      fixedTotal,
      variableTotal,
      grossExpenseTotal,
      fixedRatioPercent,
    },
    subscriptions: {
      items: subscriptionItems,
      monthlyTotal,
      skippedUnsupportedCount,
    },
  };
}

/**
 * 지정 연·월의 가계부 집계로 적자 대응 추천 결과를 산출한다 (M3-5 summary 연결용).
 * - 적자 판정은 실소비(`income − netExpense`) 기준, 나머지 근거는 결제 총액 기준이다.
 * - 예산 입력은 M3-1 `getDeficitBudgetInputs`로 조회한다 (없으면 `NO_DATA` 폴백).
 * - 3개월 비교는 당월 제외 직전 3개월 합계 기준이다.
 */
export async function getMonthlyDeficitResponse(
  db: DbClient,
  year: number,
  month: number,
  income: Decimal,
  netExpense: Decimal,
): Promise<DeficitResponse> {
  const budgets = await getDeficitBudgetInputs(db, year, month);

  const parents = await db.category.findMany({
    where: { parent_id: null, type: "expense", is_active: true },
    orderBy: [{ sort_order: "asc" }, { id: "asc" }],
  });

  const categoryComparisons: DeficitCategoryComparisonInput[] = [];
  for (const parent of parents) {
    const ids = await getCategoryDescendantIds(db, parent.id);
    const current = await sumExpense(db, year, month, {
      category_id: { in: ids },
    });
    let prev3MonthsTotal = new Decimal(0);
    for (let back = 1; back <= DEFICIT_COMPARE_MONTHS; back += 1) {
      const prev = shiftMonth(year, month, -back);
      prev3MonthsTotal = prev3MonthsTotal.plus(
        await sumExpense(db, prev.year, prev.month, {
          category_id: { in: ids },
        }),
      );
    }
    categoryComparisons.push({
      categoryKey: parent.name,
      current,
      prev3MonthsTotal,
    });
  }

  const fixedExpense = await sumExpense(db, year, month, { is_fixed: true });
  const variableExpense = await sumExpense(db, year, month, { is_fixed: false });

  const recurringItems = await db.recurringItem.findMany({
    where: { is_active: true, type: "expense" },
    include: { category: { include: { parent: true } } },
  });

  return computeDeficitResponse({
    income,
    netExpense,
    budgets,
    categoryComparisons,
    fixedExpense,
    variableExpense,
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
}

/** 집계 기준: 결제 총액(`gross`) 또는 원거래 연결 정산 차감 후 실소비(`net`) */
export type ExpenseBasis = "gross" | "net";

export type DeficitLedgerTransactionInput = SettlementLedgerTransactionInput;

export type DeficitBudgetRowInput = {
  categoryKey: string;
  budget: Decimal;
};

export type DeficitResponseByBasisInput = {
  year: number;
  month: number;
  /** 집계 기준 (기본값: "gross" — 기존 API·테스트 호환) */
  basis?: ExpenseBasis;
  /** 월 총수입 */
  income: Decimal;
  /** 월 예산 목록. null이면 NO_DATA 폴백 */
  budgets: DeficitBudgetRowInput[] | null;
  /** 비교 대상 최상위 카테고리 키 목록 (생략 시 당월·직전 3개월 거래에서 자동 수집) */
  categoryKeys?: readonly string[];
  /**
   * 당월 및 직전 3개월 원거래·연결 정산(타월 입금 포함)·미연결 정산을 모두 포함한 거래 목록.
   * 적자 판정(`is_deficit`, `deficit`)은 `basis`와 무관하게 항상 당월 실소비(`net_expense`) 기준이다.
   * `index`를 전달한 경우 생략할 수 있다.
   */
  transactions?: readonly DeficitLedgerTransactionInput[];
  /** 여러 월·서비스 간 중복 스캔을 피하기 위한 사전 인덱싱 결과 */
  index?: LinkedSettlementIndex;
  /** 이미 계산된 당월 실소비 분해 결과 (전달 시 당월 재집계를 건너뛴다) */
  currentBreakdown?: LinkedNetExpenseBreakdown;
  /** 정기 항목 목록 */
  recurringItems: DeficitSubscriptionInput[];
  /** 증가 상위 추출 개수 (기본값: DEFICIT_TOP_INCREASE_LIMIT = 3) */
  topN?: number;
};

export type DeficitResponseByBasisResult = DeficitResponse & {
  basis: ExpenseBasis;
  /** 당월 실소비 (`net_expense`, 적자 판정 근거) */
  net_expense: Decimal;
  /** 당월 결제 총액 (`gross_expense`) */
  gross_expense: Decimal;
  /**
   * `basis === "net"`일 때 카테고리·고정비 여부에 임의 배분하지 않고
   * 월 전체 실소비에만 반영한 미연결 정산 차감액 (`U_M`). `gross`일 때는 0원이다.
   */
  unallocated_reimbursement_offset: Decimal;
};

/**
 * 더치페이 원거래 연결(`linked_transaction_id`) 기준에서 `basis=gross|net`으로
 * 적자 대응 추천 근거를 순수 함수로 산출한다.
 * - 적자 판정(`is_deficit`, `deficit`)은 항상 당월 실소비(`net_expense`) 기준이다.
 * - `budget_overruns`, `top_increases`, `fixed_expense`는 선택된 `basis`를 동일하게 적용하며,
 *   직전 3개월 평균도 같은 `basis`로 산출해 비교 기준을 일치시킨다.
 * - `index`를 1회 생성해 당월·직전 3개월 집계가 재사용하며, 고정비/변동비는
 *   `currentBreakdown` 결과를 그대로 사용한다.
 */
export function computeDeficitResponseByBasis(
  input: DeficitResponseByBasisInput,
): DeficitResponseByBasisResult {
  const basis: ExpenseBasis = input.basis ?? "gross";

  const index = input.index ?? indexLinkedSettlements(input.transactions ?? []);
  const currentBreakdown =
    input.currentBreakdown ??
    computeLinkedNetExpenseBreakdown({
      year: input.year,
      month: input.month,
      index,
    });

  const currentByKey = new Map(
    currentBreakdown.by_category.map((row) => [row.category_key, row]),
  );

  const prevTotalsByKey = new Map<string, Decimal>();
  const discoveredKeys = new Set<string>(currentByKey.keys());

  for (let back = 1; back <= DEFICIT_COMPARE_MONTHS; back += 1) {
    const prev = shiftMonth(input.year, input.month, -back);
    const prevBreakdown = computeLinkedNetExpenseBreakdown({
      year: prev.year,
      month: prev.month,
      index,
    });
    for (const row of prevBreakdown.by_category) {
      discoveredKeys.add(row.category_key);
      const amount = basis === "net" ? row.net_amount : row.gross_amount;
      const prevSum = prevTotalsByKey.get(row.category_key) ?? new Decimal(0);
      prevTotalsByKey.set(row.category_key, prevSum.plus(amount));
    }
  }

  const targetKeys = input.categoryKeys
    ? [...new Set(input.categoryKeys)]
    : [...discoveredKeys];

  const categoryComparisons: DeficitCategoryComparisonInput[] = targetKeys.map((key) => {
    const currentRow = currentByKey.get(key);
    const currentAmount = currentRow
      ? basis === "net"
        ? currentRow.net_amount
        : currentRow.gross_amount
      : new Decimal(0);
    return {
      categoryKey: key,
      current: currentAmount,
      prev3MonthsTotal: prevTotalsByKey.get(key) ?? new Decimal(0),
    };
  });

  const budgets: DeficitBudgetInput[] | null =
    input.budgets === null
      ? null
      : input.budgets.map((row) => {
          const currentRow = currentByKey.get(row.categoryKey);
          const spent = currentRow
            ? basis === "net"
              ? currentRow.net_amount
              : currentRow.gross_amount
            : new Decimal(0);
          return {
            categoryKey: row.categoryKey,
            budget: row.budget,
            spent,
          };
        });

  const fixedExpense =
    basis === "net"
      ? currentBreakdown.fixed_net_expense
      : currentBreakdown.fixed_gross_expense;
  const variableExpense =
    basis === "net"
      ? currentBreakdown.variable_net_expense
      : currentBreakdown.variable_gross_expense;

  const response = computeDeficitResponse({
    income: input.income,
    netExpense: currentBreakdown.net_expense,
    budgets,
    categoryComparisons,
    fixedExpense,
    variableExpense,
    recurringItems: input.recurringItems,
    topN: input.topN,
  });

  return {
    ...response,
    basis,
    net_expense: currentBreakdown.net_expense,
    gross_expense: currentBreakdown.gross_expense,
    unallocated_reimbursement_offset:
      basis === "net"
        ? currentBreakdown.unallocated_reimbursement_offset
        : new Decimal(0),
  };
}
