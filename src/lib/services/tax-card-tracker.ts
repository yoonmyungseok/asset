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

export interface TaxCardTrackerResult {
  year: number;
  total_salary: number | null;
  threshold: Decimal;
  eligible_total: Decimal;
  unmapped_total: Decimal;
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
      category: true,
      payment_method: true,
      card: true,
      tags: { include: { tag: true } },
    },
  });

  const amountByCode = new Map<string, Decimal>();
  let unmappedTotal = new Decimal(0);
  const monthlyEligible = Array.from({ length: 12 }, () => new Decimal(0));

  for (const tx of transactions) {
    const keys: Array<[string, string]> = [
      ["transaction_type", tx.type],
      ["category", tx.category.name],
    ];
    if (tx.payment_method) {
      keys.push(["payment_method", tx.payment_method.name]);
    }
    if (tx.card) {
      keys.push(["card_type", tx.card.card_type]);
    }
    for (const tag of tx.tags) {
      keys.push(["tag", tag.tag.name]);
    }

    const matched = mappings.filter((mapping) =>
      keys.some(
        ([kind, value]) =>
          mapping.source_kind === kind && mapping.source_value === value,
      ),
    );
    if (matched.some((mapping) => mapping.deduction_code === "EXCLUDED")) {
      continue;
    }
    const best = matched[0];
    if (!best) {
      unmappedTotal = unmappedTotal.plus(toDecimal(tx.amount));
      continue;
    }
    const amount = toDecimal(tx.amount);
    amountByCode.set(
      best.deduction_code,
      (amountByCode.get(best.deduction_code) ?? new Decimal(0)).plus(amount),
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
