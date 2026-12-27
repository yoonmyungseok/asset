import Decimal from "decimal.js";

import type { PrismaClient } from "@prisma/client";

import { toDecimal } from "@/lib/decimal";
import { ServiceError } from "@/lib/service-error";
import { applySqliteDateRange } from "@/lib/sqlite-date-filter";
import { TAX_CARD_2027_DRAFT } from "@/lib/data/tax-card-rules-2027";

type DbClient = PrismaClient | Prisma.TransactionClient;

// NOTE: Prisma 네임스페이스 타입만 쓰므로 값 import는 PrismaClient 하나다.
import type { Prisma } from "@prisma/client";

export interface TaxCodeBreakdown {
  code: string;
  label: string;
  rate: number;
  amount: Decimal;
  deduction: Decimal;
}

export interface TaxMonthly {
  month: number;
  eligible: Decimal;
}

export interface TaxCategoryRef {
  name: string;
  parent?: { name: string } | null;
}

/**
 * 카테고리 전체 경로 키. 2단계까지만 지원하므로 `부모/잎` 또는 부모가 없으면 잎
 * 이름 그대로다. 잎 이름이 중복되는 `기타`·`식비`·`문화`를 구분하기 위해
 * 집계 매칭은 이 키(`category_path`)를 우선으로 사용한다.
 */
export function buildCategoryPathKey(category: TaxCategoryRef): string {
  if (category.parent?.name) {
    return `${category.parent.name}/${category.name}`;
  }
  return category.name;
}

export interface TaxMappingMatchInput {
  type: string;
  category: TaxCategoryRef;
  payment_method?: { name: string } | null;
  card?: { card_type: string } | null;
  tags: ReadonlyArray<{ tag: { name: string } }>;
}

export interface TaxMappingRule {
  source_kind: string;
  source_value: string;
  deduction_code: string;
  priority: number;
}

/**
 * `category_path`(부모/잎) 매핑이 관리하는 잎 이름 집합을 구한다.
 * 같은 잎 이름이 다른 부모 아래에 존재할 때 하위 호환용 `category` 잎 매핑이
 * 잘못 전파되지 않도록 차단하는 데 사용한다.
 */
export function collectPathGovernedLeaves(
  mappings: ReadonlyArray<TaxMappingRule>,
): Set<string> {
  const leaves = new Set<string>();
  for (const mapping of mappings) {
    if (
      mapping.source_kind === "category_path" &&
      mapping.source_value.includes("/")
    ) {
      const slashIndex = mapping.source_value.lastIndexOf("/");
      leaves.add(mapping.source_value.slice(slashIndex + 1));
    }
  }
  return leaves;
}

/**
 * 단일 거래의 공제 코드를 우선순위에 따라 판정한다.
 * - `EXCLUDED`가 하나라도 매칭되면 항상 제외한다.
 * - 부모가 있는 카테고리는 해당 잎 이름이 `category_path` 규칙으로 관리 중이면
 *   모호한 `category` 잎 fallback 매칭을 적용하지 않는다.
 * - 어떤 규칙도 매칭되지 않으면 `null`(미분류)을 반환한다.
 */
export function resolveTransactionDeductionCode(
  tx: TaxMappingMatchInput,
  mappings: ReadonlyArray<TaxMappingRule>,
  pathGovernedLeaves: ReadonlySet<string> = collectPathGovernedLeaves(mappings),
): string | null {
  const keys: Array<[string, string]> = [
    ["transaction_type", tx.type],
    ["category_path", buildCategoryPathKey(tx.category)],
  ];
  const canUseLeafFallback =
    !tx.category.parent?.name || !pathGovernedLeaves.has(tx.category.name);
  if (canUseLeafFallback) {
    keys.push(["category", tx.category.name]);
  }
  if (tx.payment_method) {
    keys.push(["payment_method", tx.payment_method.name]);
  }
  if (tx.card) {
    keys.push(["card_type", tx.card.card_type]);
  }
  for (const tag of tx.tags) {
    keys.push(["tag", tag.tag.name]);
  }

  const matched = mappings
    .filter((mapping) =>
      keys.some(
        ([kind, value]) =>
          mapping.source_kind === kind && mapping.source_value === value,
      ),
    )
    .sort((a, b) => b.priority - a.priority);

  if (matched.some((mapping) => mapping.deduction_code === "EXCLUDED")) {
    return "EXCLUDED";
  }
  return matched[0]?.deduction_code ?? null;
}

export interface TaxCardTrackerResult {
  year: number;
  total_salary: number | null;
  threshold: Decimal;
  eligible_total: Decimal;
  unmapped_total: Decimal;
  unmapped_count: number;
  over_threshold: Decimal;
  progress_rate: Decimal;
  base_limit: number | null;
  raw_deduction: Decimal;
  expected_deduction: Decimal;
  by_code: TaxCodeBreakdown[];
  monthly: TaxMonthly[];
}

function yearBounds(year: number): { from: string; to: string } {
  return {
    from: `${year}-01-01T00:00:00.000Z`,
    to: `${year}-12-31T23:59:59.999Z`,
  };
}

function baseLimitFor(totalSalary: number | null, rule: {
  base_limit_under_70m: number;
  base_limit_70m_to_120m: number;
  base_limit_over_120m: number;
}): number | null {
  if (totalSalary == null) {
    return null;
  }
  if (totalSalary <= 70_000_000) {
    return rule.base_limit_under_70m;
  }
  if (totalSalary <= 120_000_000) {
    return rule.base_limit_70m_to_120m;
  }
  return rule.base_limit_over_120m;
}

/**
 * 연말정산 카드공제 집계. 초과분(대상액 − 시작선)을 유형별 금액 비례로 배분해
 * 공제율을 적용한다(단순화 가정. 실제 세법의 항목별 우선 배분과 다를 수 있음).
 */
export async function getTaxCardTracker(
  db: DbClient,
  year: number,
): Promise<TaxCardTrackerResult> {
  const rule = await db.taxCardRuleYear.findUnique({ where: { year } });
  if (!rule) {
    throw new ServiceError(404, `${year}년 공제 기준표가 없습니다. 시드를 실행하세요.`);
  }

  const rates = await db.taxCardRate.findMany({
    where: { rule_year_id: rule.id },
  });
  const rateByCode = new Map(rates.map((rate) => [rate.code, rate]));
  const labelByCode = new Map<string, string>(
    TAX_CARD_2027_DRAFT.rates.map((rate) => [rate.code, rate.label]),
  );

  const mappings = await db.taxDeductionMapping.findMany({
    where: { rule_year_id: rule.id },
    orderBy: { priority: "desc" },
  });

  const { from, to } = yearBounds(year);
  const transactions = await db.ledgerTransaction.findMany({
    where: await applySqliteDateRange(
      { type: "expense" },
      "ledger_transactions",
      from,
      to,
    ),
    include: {
      category: { include: { parent: true } },
      payment_method: true,
      card: true,
      tags: { include: { tag: true } },
    },
  });

  const amountByCode = new Map<string, Decimal>();
  let unmappedTotal = new Decimal(0);
  let unmappedCount = 0;
  const monthlyEligible = Array.from({ length: 12 }, () => new Decimal(0));
  const pathGovernedLeaves = collectPathGovernedLeaves(mappings);

  for (const tx of transactions) {
    const code = resolveTransactionDeductionCode(tx, mappings, pathGovernedLeaves);
    if (code === "EXCLUDED") {
      continue;
    }
    if (code === null) {
      unmappedTotal = unmappedTotal.plus(toDecimal(tx.amount));
      unmappedCount += 1;
      continue;
    }
    const amount = toDecimal(tx.amount);
    amountByCode.set(
      code,
      (amountByCode.get(code) ?? new Decimal(0)).plus(amount),
    );
    const month = new Date(tx.transaction_date).getUTCMonth();
    monthlyEligible[month] = monthlyEligible[month].plus(amount);
  }

  const eligibleTotal = [...amountByCode.values()].reduce(
    (sum, amount) => sum.plus(amount),
    new Decimal(0),
  );
  const threshold = new Decimal(rule.total_salary ?? 0).mul(rule.threshold_rate).floor();
  const overThreshold = Decimal.max(0, eligibleTotal.minus(threshold));
  const progressRate = threshold.gt(0)
    ? eligibleTotal.div(threshold)
    : new Decimal(0);

  // 초과분을 유형별 금액 비례로 배분한 뒤 공제율을 곱한다.
  const byCode: TaxCodeBreakdown[] = [...amountByCode.entries()].map(
    ([code, amount]) => {
      const rate = rateByCode.get(code)?.rate ?? 0;
      const share = eligibleTotal.gt(0) ? amount.div(eligibleTotal) : new Decimal(0);
      const deduction = overThreshold.mul(share).mul(rate).floor();
      return {
        code,
        label: rateByCode.get(code)?.label ?? labelByCode.get(code) ?? code,
        rate,
        amount,
        deduction,
      };
    },
  );
  byCode.sort((a, b) => b.amount.comparedTo(a.amount));

  const rawDeduction = byCode.reduce(
    (sum, row) => sum.plus(row.deduction),
    new Decimal(0),
  );
  const baseLimit = baseLimitFor(rule.total_salary, rule);
  const cap = baseLimit == null
    ? null
    : new Decimal(baseLimit + rule.extra_limit);
  const expectedDeduction = cap == null ? rawDeduction : Decimal.min(rawDeduction, cap);

  return {
    year,
    total_salary: rule.total_salary,
    threshold,
    eligible_total: eligibleTotal,
    unmapped_total: unmappedTotal,
    unmapped_count: unmappedCount,
    over_threshold: overThreshold,
    progress_rate: progressRate,
    base_limit: baseLimit,
    raw_deduction: rawDeduction,
    expected_deduction: expectedDeduction,
    by_code: byCode,
    monthly: monthlyEligible.map((eligible, index) => ({
      month: index + 1,
      eligible,
    })),
  };
}

export async function updateTaxProfile(
  db: DbClient,
  year: number,
  totalSalary: number,
): Promise<{ year: number; total_salary: number }> {
  const draft = TAX_CARD_2027_DRAFT;
  const limitFor = (max: number | null, fallback: number) =>
    draft.baseLimits.find((row) => row.maxTotalSalary === max)?.baseLimit ?? fallback;

  const rule = await db.taxCardRuleYear.upsert({
    where: { year },
    update: { total_salary: totalSalary },
    create: {
      year,
      total_salary: totalSalary,
      threshold_rate: draft.thresholdRate,
      base_limit_under_70m: limitFor(70_000_000, 3000000),
      base_limit_70m_to_120m: limitFor(120_000_000, 2500000),
      base_limit_over_120m: limitFor(null, 2000000),
      extra_limit: draft.extraLimit.amount,
      status: draft.status,
      source_note: draft.sourceNote,
    },
  });
  return { year: rule.year, total_salary: rule.total_salary ?? totalSalary };
}
