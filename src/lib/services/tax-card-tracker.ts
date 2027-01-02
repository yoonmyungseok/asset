import Decimal from "decimal.js";

import type { Prisma, PrismaClient } from "@/generated/prisma/client";

import { toDecimal } from "@/lib/decimal";
import { ServiceError } from "@/lib/service-error";
import { applySqliteDateRange } from "@/lib/sqlite-date-filter";
import { TAX_CARD_2027_DRAFT } from "@/lib/data/tax-card-rules-2027";
import {
  CASH_RECEIPT_TAG,
  CASH_RECEIPT_UNISSUED_TAG,
  isCashReceiptEligiblePayment,
} from "@/lib/utils/tax-deduction-tags";

type DbClient = PrismaClient | Prisma.TransactionClient;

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
  // 카드가 없는 현금·계좌이체·선불(네이버페이·상품권·지역화폐) 거래에 #현금영수증 태그가 붙은 경우에만 파생 키를 부여한다.
  // 카드 결제에 태그가 잘못 붙더라도 카드 공제 유형(CREDIT/DEBIT_CASH)을 덮어쓰지 않는다.
  const hasCashReceiptTag = tx.tags.some((tag) => tag.tag.name === CASH_RECEIPT_TAG);
  const hasCashReceiptUnissuedTag = tx.tags.some(
    (tag) => tag.tag.name === CASH_RECEIPT_UNISSUED_TAG,
  );
  if (!tx.card && isCashReceiptEligiblePayment(tx.payment_method?.name) && hasCashReceiptTag) {
    keys.push(["cash_receipt", "issued"]);
  }
  if (!tx.card && hasCashReceiptUnissuedTag) {
    keys.push(["cash_receipt", "unissued"]);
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
  // 시드 재실행 전 DB에서도 카드 외 지출의 #미발급확정 태그를 안전하게 제외 처리한다.
  if (!tx.card && hasCashReceiptUnissuedTag) {
    return "EXCLUDED";
  }
  return matched[0]?.deduction_code ?? null;
}

export interface TaxBaseLimitRow {
  max_total_salary: number | null;
  min_child_count: number;
  base_limit: number;
  label?: string | null;
}

export interface ResolvedBaseLimit {
  base_limit: number;
  label: string | null;
}

export interface LegacyBaseLimitColumns {
  base_limit_under_70m: number;
  base_limit_70m_to_120m: number;
  base_limit_over_120m: number;
}

/**
 * 총급여와 공제 대상 자녀 수를 기준으로 기본 공제한도를 판정한다.
 * 1) 총급여 이하인 구간 중 상한(max_total_salary)이 가장 작은 구간을 고른다(null은 상한 없음).
 * 2) 해당 구간 안에서 min_child_count <= childCount인 행 중 min_child_count가 가장 큰 행을 적용한다.
 * 3) 일치 행이 없으면 레거시 3개 컬럼으로 fallback한다(마이그레이션 전환기 안전장치).
 */
export function resolveBaseLimit(
  totalSalary: number | null,
  childCount: number,
  limits: ReadonlyArray<TaxBaseLimitRow>,
  legacyRule?: LegacyBaseLimitColumns,
): ResolvedBaseLimit | null {
  if (totalSalary == null) {
    return null;
  }

  const safeChildCount = Number.isFinite(childCount)
    ? Math.max(0, Math.floor(childCount))
    : 0;

  const eligibleRows = limits.filter(
    (row) => row.max_total_salary == null || totalSalary <= row.max_total_salary,
  );

  if (eligibleRows.length > 0) {
    const finiteMaxes = eligibleRows
      .map((row) => row.max_total_salary)
      .filter((max): max is number => max != null);
    const selectedMax =
      finiteMaxes.length > 0 ? Math.min(...finiteMaxes) : null;

    const bracketRows = eligibleRows.filter(
      (row) => row.max_total_salary === selectedMax,
    );
    const matchingChildRows = bracketRows
      .filter((row) => row.min_child_count <= safeChildCount)
      .sort((a, b) => b.min_child_count - a.min_child_count);

    const best = matchingChildRows[0];
    if (best) {
      return {
        base_limit: best.base_limit,
        label: best.label ?? null,
      };
    }
  }

  if (!legacyRule) {
    return null;
  }
  if (totalSalary <= 70_000_000) {
    return { base_limit: legacyRule.base_limit_under_70m, label: "총급여 7,000만원 이하" };
  }
  if (totalSalary <= 120_000_000) {
    return { base_limit: legacyRule.base_limit_70m_to_120m, label: "총급여 7,000만원 초과 1.2억원 이하" };
  }
  return { base_limit: legacyRule.base_limit_over_120m, label: "총급여 1.2억원 초과" };
}

export type TaxCardPhase =
  | "salary_required"
  | "before_threshold"
  | "after_threshold"
  | "limit_reached";

export interface TaxCardScenario {
  phase: TaxCardPhase;
  recommended_payment: "credit" | "debit_cash" | "any" | null;
  remaining_to_threshold: Decimal;
  remaining_deduction_limit: Decimal;
  credit_rate_percent: number;
  debit_cash_rate_percent: number;
  summary: string;
}

export interface ComputeTaxCardScenarioInput {
  totalSalary: number | null;
  threshold: Decimal;
  eligibleTotal: Decimal;
  rawDeduction: Decimal;
  expectedDeduction: Decimal;
  totalLimit: Decimal | null;
  creditRate: number;
  debitCashRate: number;
}

function formatKrw(value: Decimal): string {
  return `${Number(value.floor().toFixed(0)).toLocaleString("ko-KR")}원`;
}

/**
 * 25% 시작선과 총 공제한도를 기준으로 현재 시점의 카드 사용 전환 시나리오를 산출한다.
 * - 총급여 미입력(또는 0 이하): salary_required
 * - 시작선 미도달: before_threshold (혜택 좋은 신용카드 우선)
 * - 총 공제한도 도달: limit_reached (혜택 좋은 카드 자유 선택)
 * - 시작선 도달·한도 여유: after_threshold (체크카드·현금영수증 우선)
 */
export function computeTaxCardScenario(
  input: ComputeTaxCardScenarioInput,
): TaxCardScenario {
  const creditRatePercent = Math.round(input.creditRate * 100);
  const debitCashRatePercent = Math.round(input.debitCashRate * 100);
  const remainingToThreshold = Decimal.max(
    0,
    input.threshold.minus(input.eligibleTotal),
  );
  const remainingDeductionLimit =
    input.totalLimit != null
      ? Decimal.max(0, input.totalLimit.minus(input.expectedDeduction))
      : new Decimal(0);

  if (input.totalSalary == null || input.totalSalary <= 0 || input.threshold.lte(0)) {
    return {
      phase: "salary_required",
      recommended_payment: null,
      remaining_to_threshold: new Decimal(0),
      remaining_deduction_limit: new Decimal(0),
      credit_rate_percent: creditRatePercent,
      debit_cash_rate_percent: debitCashRatePercent,
      summary: "총급여를 입력하면 25% 시작선과 카드 전환 시점이 계산됩니다.",
    };
  }

  if (input.eligibleTotal.lt(input.threshold)) {
    return {
      phase: "before_threshold",
      recommended_payment: "credit",
      remaining_to_threshold: remainingToThreshold,
      remaining_deduction_limit: remainingDeductionLimit,
      credit_rate_percent: creditRatePercent,
      debit_cash_rate_percent: debitCashRatePercent,
      summary: `25% 시작선까지 ${formatKrw(remainingToThreshold)} 남았습니다. 도달 전에는 혜택 좋은 신용카드 사용이 유리합니다.`,
    };
  }

  if (input.totalLimit != null && input.rawDeduction.gte(input.totalLimit)) {
    return {
      phase: "limit_reached",
      recommended_payment: "any",
      remaining_to_threshold: new Decimal(0),
      remaining_deduction_limit: new Decimal(0),
      credit_rate_percent: creditRatePercent,
      debit_cash_rate_percent: debitCashRatePercent,
      summary: "예상 공제액이 총 한도(기본+추가)에 도달했습니다. 이후 결제는 혜택이 좋은 카드를 선택하세요.",
    };
  }

  const limitNote =
    input.totalLimit != null
      ? ` (총 한도 잔여 ${formatKrw(remainingDeductionLimit)})`
      : "";
  return {
    phase: "after_threshold",
    recommended_payment: "debit_cash",
    remaining_to_threshold: new Decimal(0),
    remaining_deduction_limit: remainingDeductionLimit,
    credit_rate_percent: creditRatePercent,
    debit_cash_rate_percent: debitCashRatePercent,
    summary: `25% 시작선을 넘었습니다. 체크카드·현금영수증(${debitCashRatePercent}%) 사용이 신용카드(${creditRatePercent}%)보다 유리합니다${limitNote}.`,
  };
}

export interface TaxCardTrackerResult {
  year: number;
  total_salary: number | null;
  child_count: number;
  threshold: Decimal;
  eligible_total: Decimal;
  /** 지출 통계 제외(모임카드 등) 거래 중 연말정산 공제 대상에 포함된 합계 */
  excluded_stats_eligible_total: Decimal;
  /** 지출 통계 제외(모임카드 등) 거래 중 연말정산 공제 대상에 포함된 건수 */
  excluded_stats_eligible_count: number;
  unmapped_total: Decimal;
  unmapped_count: number;
  over_threshold: Decimal;
  progress_rate: Decimal;
  base_limit: number | null;
  base_limit_label: string | null;
  status: string;
  raw_deduction: Decimal;
  expected_deduction: Decimal;
  scenario: TaxCardScenario;
  by_code: TaxCodeBreakdown[];
  monthly: TaxMonthly[];
}

function yearBounds(year: number): { from: string; to: string } {
  return {
    from: `${year}-01-01T00:00:00.000Z`,
    to: `${year}-12-31T23:59:59.999Z`,
  };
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

  const [rates, mappings, baseLimits] = await Promise.all([
    db.taxCardRate.findMany({ where: { rule_year_id: rule.id } }),
    db.taxDeductionMapping.findMany({
      where: { rule_year_id: rule.id },
      orderBy: { priority: "desc" },
    }),
    db.taxCardBaseLimit.findMany({ where: { rule_year_id: rule.id } }),
  ]);
  const rateByCode = new Map(rates.map((rate) => [rate.code, rate]));
  const labelByCode = new Map<string, string>(
    TAX_CARD_2027_DRAFT.rates.map((rate) => [rate.code, rate.label]),
  );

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
  let excludedStatsEligibleTotal = new Decimal(0);
  let excludedStatsEligibleCount = 0;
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
    if (tx.exclude_from_stats) {
      excludedStatsEligibleTotal = excludedStatsEligibleTotal.plus(amount);
      excludedStatsEligibleCount += 1;
    }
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
  const resolvedLimit = resolveBaseLimit(
    rule.total_salary,
    rule.child_count,
    baseLimits,
    rule,
  );
  const baseLimit = resolvedLimit?.base_limit ?? null;
  const baseLimitLabel = resolvedLimit?.label ?? null;
  // 추가한도는 총급여 7천만원 기준 2구간이다(조특법 제126조의2 제11항제1호).
  const extraLimit =
    rule.total_salary != null && rule.total_salary > 70_000_000
      ? rule.extra_limit_over_70m
      : rule.extra_limit;
  const cap = baseLimit == null ? null : new Decimal(baseLimit + extraLimit);
  const expectedDeduction = cap == null ? rawDeduction : Decimal.min(rawDeduction, cap);
  const draftRate = (code: string, fallback: number) =>
    TAX_CARD_2027_DRAFT.rates.find((row) => row.code === code)?.rate ?? fallback;
  const scenario = computeTaxCardScenario({
    totalSalary: rule.total_salary,
    threshold,
    eligibleTotal,
    rawDeduction,
    expectedDeduction,
    totalLimit: cap,
    creditRate: rateByCode.get("CREDIT")?.rate ?? draftRate("CREDIT", 0.15),
    debitCashRate: rateByCode.get("DEBIT_CASH")?.rate ?? draftRate("DEBIT_CASH", 0.3),
  });

  return {
    year,
    total_salary: rule.total_salary,
    child_count: rule.child_count,
    threshold,
    eligible_total: eligibleTotal,
    excluded_stats_eligible_total: excludedStatsEligibleTotal,
    excluded_stats_eligible_count: excludedStatsEligibleCount,
    unmapped_total: unmappedTotal,
    unmapped_count: unmappedCount,
    over_threshold: overThreshold,
    progress_rate: progressRate,
    base_limit: baseLimit,
    base_limit_label: baseLimitLabel,
    status: rule.status,
    raw_deduction: rawDeduction,
    expected_deduction: expectedDeduction,
    scenario,
    by_code: byCode,
    monthly: monthlyEligible.map((eligible, index) => ({
      month: index + 1,
      eligible,
    })),
  };
}

export interface UpdateTaxProfileInput {
  year: number;
  total_salary?: number;
  child_count?: number;
}

export async function updateTaxProfile(
  db: DbClient,
  input: UpdateTaxProfileInput,
): Promise<{ year: number; total_salary: number | null; child_count: number }> {
  const draft = TAX_CARD_2027_DRAFT;
  const limitFor = (max: number | null, fallback: number) =>
    draft.baseLimits.find((row) => row.maxTotalSalary === max)?.baseLimit ?? fallback;
  const extraFor = (max: number | null, fallback: number) =>
    draft.extraLimit.tiers.find((tier) => tier.maxTotalSalary === max)?.amount ?? fallback;

  const updateData: { total_salary?: number; child_count?: number } = {};
  if (input.total_salary !== undefined) {
    updateData.total_salary = input.total_salary;
  }
  if (input.child_count !== undefined) {
    updateData.child_count = input.child_count;
  }

  const rule = await db.taxCardRuleYear.upsert({
    where: { year: input.year },
    update: updateData,
    create: {
      year: input.year,
      total_salary: input.total_salary ?? null,
      child_count: input.child_count ?? 0,
      threshold_rate: draft.thresholdRate,
      base_limit_under_70m: limitFor(70_000_000, 3000000),
      base_limit_70m_to_120m: limitFor(120_000_000, 2500000),
      base_limit_over_120m: limitFor(null, 2000000),
      extra_limit: extraFor(70_000_000, 2000000),
      extra_limit_over_70m: extraFor(null, 1000000),
      status: draft.status,
      source_note: draft.sourceNote,
    },
  });
  return {
    year: rule.year,
    total_salary: rule.total_salary,
    child_count: rule.child_count,
  };
}
