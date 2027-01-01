import type { Prisma, PrismaClient } from "@prisma/client";
import Decimal from "decimal.js";

import { toDecimal } from "@/lib/decimal";
import { ServiceError } from "@/lib/service-error";
import { getCategoryDescendantIds } from "@/lib/services/core";
import type { DeficitBudgetInput } from "@/lib/services/deficit-response";
import {
  applySqliteDateRange,
  monthSqliteDateBounds,
} from "@/lib/sqlite-date-filter";
import {
  BUDGET_EXCLUDED_CATEGORY_NAMES,
  isBudgetableCategory,
} from "@/lib/utils/ledger";

type DbClient = PrismaClient | Prisma.TransactionClient;

export const BUDGET_INCLUDE = {
  category: { include: { parent: true } },
} as const;

export type BudgetUpsertInput = {
  category_id: number;
  year: number;
  month: number;
  amount: Decimal;
};

/**
 * 예산 대상 카테고리를 검증한다.
 * M3-1 결정사항: 예산은 최상위(`parent_id = null`) 지출(`type = expense`) 활성 카테고리 단위로만
 * 관리한다. 월 집계(`summary by_category`)와 M3-4(`categoryKey = 부모 카테고리명`)가 같은
 * 단위이므로 잎 카테고리 지정은 422로 거부한다.
 */
async function assertBudgetableCategory(db: DbClient, categoryId: number) {
  const category = await db.category.findUnique({ where: { id: categoryId } });
  if (!category) {
    throw new ServiceError(404, "카테고리를 찾을 수 없습니다.");
  }
  if (!isBudgetableCategory(category)) {
    throw new ServiceError(
      422,
      "예산은 내부이체·반환예정을 제외한 최상위 지출 카테고리에만 설정할 수 있습니다.",
    );
  }
  return category;
}

export async function upsertBudget(db: DbClient, input: BudgetUpsertInput) {
  const category = await assertBudgetableCategory(db, input.category_id);
  return {
    row: await db.budget.upsert({
      where: {
        category_id_year_month: {
          category_id: input.category_id,
          year: input.year,
          month: input.month,
        },
      },
      create: {
        category_id: input.category_id,
        year: input.year,
        month: input.month,
        amount: input.amount,
      },
      update: { amount: input.amount },
      include: BUDGET_INCLUDE,
    }),
    category,
  };
}

export async function updateBudget(db: DbClient, id: number, amount: Decimal) {
  const existing = await db.budget.findUnique({
    where: { id },
    include: BUDGET_INCLUDE,
  });
  if (!existing) {
    throw new ServiceError(404, "예산을 찾을 수 없습니다.");
  }
  return db.budget.update({
    where: { id },
    data: { amount },
    include: BUDGET_INCLUDE,
  });
}

export async function deleteBudget(db: DbClient, id: number) {
  const existing = await db.budget.findUnique({ where: { id } });
  if (!existing) {
    throw new ServiceError(404, "예산을 찾을 수 없습니다.");
  }
  await db.budget.delete({ where: { id } });
}

export type BudgetPerformanceItem = {
  id: number;
  category_id: number;
  category_name: string;
  budget: Decimal;
  /** 당월 결제 총액(`type = expense`, 자손 포함). M3-4 예산 초과와 같은 기준이다. */
  spent: Decimal;
  /** 사용률 = spent ÷ budget × 100 (소수 둘째 자리). 예산 0원이면 null. */
  usage_rate_percent: Decimal | null;
  overrun: Decimal;
  is_overrun: boolean;
};

/**
 * 지정 월의 예산별 실적(결제 총액 기준)을 계산한다.
 * 정렬은 M3-4 예산 초과와 동일하게 초과액 내림차순 → 사용률 내림차순 → 카테고리명 오름차순이다.
 */
export async function getMonthlyBudgetPerformance(
  db: DbClient,
  year: number,
  month: number,
): Promise<BudgetPerformanceItem[]> {
  const budgets = await db.budget.findMany({
    where: {
      year,
      month,
      category: {
        name: { notIn: [...BUDGET_EXCLUDED_CATEGORY_NAMES] },
      },
    },
    include: BUDGET_INCLUDE,
    orderBy: [{ category: { sort_order: "asc" } }, { category: { id: "asc" } }],
  });
  const { from, to } = monthSqliteDateBounds(year, month);

  const items: BudgetPerformanceItem[] = [];
  for (const budget of budgets) {
    const ids = await getCategoryDescendantIds(db, budget.category_id);
    const spentAgg = await db.ledgerTransaction.aggregate({
      where: await applySqliteDateRange(
        { type: "expense", category_id: { in: ids } },
        "ledger_transactions",
        from,
        to,
      ),
      _sum: { amount: true },
    });
    const spent = toDecimal(spentAgg._sum.amount);
    const budgetAmount = toDecimal(budget.amount);
    const usageRatePercent = budgetAmount.gt(0)
      ? spent.div(budgetAmount).times(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : null;
    const overrun = Decimal.max(0, spent.minus(budgetAmount));
    items.push({
      id: budget.id,
      category_id: budget.category_id,
      category_name: budget.category.name,
      budget: budgetAmount,
      spent,
      usage_rate_percent: usageRatePercent,
      overrun,
      is_overrun: overrun.gt(0),
    });
  }

  items.sort((a, b) => {
    const byOverrun = b.overrun.comparedTo(a.overrun);
    if (byOverrun !== 0) {
      return byOverrun;
    }
    const usageA = a.usage_rate_percent ?? new Decimal(-1);
    const usageB = b.usage_rate_percent ?? new Decimal(-1);
    const byUsage = usageB.comparedTo(usageA);
    if (byUsage !== 0) {
      return byUsage;
    }
    return a.category_name.localeCompare(b.category_name, "ko");
  });
  return items;
}

export type BudgetResponseItem = {
  id: number;
  category_id: number;
  category_name: string;
  year: number;
  month: number;
  budget: Decimal;
  spent: Decimal;
  usage_rate_percent: Decimal | null;
  overrun: Decimal;
  is_overrun: boolean;
};

export function toBudgetResponseItem(
  row: {
    id: number;
    category_id: number;
    year: number;
    month: number;
    amount: Decimal;
    category: { name: string };
  },
  performance?: BudgetPerformanceItem,
): BudgetResponseItem {
  return {
    id: row.id,
    category_id: row.category_id,
    category_name: row.category.name,
    year: row.year,
    month: row.month,
    budget: toDecimal(row.amount),
    spent: performance?.spent ?? new Decimal(0),
    usage_rate_percent: performance?.usage_rate_percent ?? null,
    overrun: performance?.overrun ?? new Decimal(0),
    is_overrun: performance?.is_overrun ?? false,
  };
}

/**
 * M3-4 `computeDeficitResponse`가 소비하는 예산 입력으로 변환한다.
 * 해당 월 예산 행이 하나도 없으면 null을 반환해 M3-4의 `NO_DATA` 폴백을 탄다 (M3-1 미설정 포함).
 */
export async function getDeficitBudgetInputs(
  db: DbClient,
  year: number,
  month: number,
): Promise<DeficitBudgetInput[] | null> {
  const performance = await getMonthlyBudgetPerformance(db, year, month);
  if (performance.length === 0) {
    return null;
  }
  return performance.map((item) => ({
    categoryKey: item.category_name,
    budget: item.budget,
    spent: item.spent,
  }));
}
