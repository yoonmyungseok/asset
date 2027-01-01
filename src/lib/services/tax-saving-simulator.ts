import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import Decimal from "decimal.js";

import { getTaxCardTracker } from "@/lib/services/tax-card-tracker";

/**
 * M5-1 통합 절세 시뮬레이터 (순수 함수 + DB 조회).
 *
 * 한 화면에 묶어 보여줄 3요소:
 * 1) 카드 소득공제 → 절세액 환산 (소득공제액 × 간이 한계세율)
 * 2) 연금계좌(연금저축·IRP) 세액공제
 * 3) ISA 만기 → 연금 전환 추가 한도
 *
 * 전부 추정치다. 실제 세액은 과세표준·종합소득·부양가족·보험료 등 변수로
 * 달라지므로 화면에 "참고용 추정치" 문구를 반드시 함께 둔다.
 */

/** 연금 세액공제 한도 (연금저축 + IRP 합산, 단순화). */
export const PENSION_CREDIT_LIMIT = 9_000_000;

/** ISA 전환 추가 한도: 전환액의 10%, 최대 300만원. */
export const ISA_CONVERSION_BONUS_RATE = 0.1;
export const ISA_CONVERSION_BONUS_CAP = 3_000_000;

/** 총급여 기준 세액공제율 (지방소득세 포함). */
export const PENSION_CREDIT_RATE_LOW = 0.165;
export const PENSION_CREDIT_RATE_HIGH = 0.132;
export const PENSION_CREDIT_RATE_THRESHOLD = 55_000_000;

export interface MarginalBracket {
  maxTotalSalary: number | null;
  rate: number;
  label: string;
}

/**
 * 카드 소득공제 → 절세액 환산용 간이 한계세율 (총급여 기준, 지방소득세 10% 가산).
 * 과세표준 기준이 아니라 추정치임을 전제로 한 단순화다.
 */
export const MARGINAL_RATE_BRACKETS: MarginalBracket[] = [
  { maxTotalSalary: 50_000_000, rate: 0.066, label: "총급여 5,000만원 이하 (간이 6.6%)" },
  { maxTotalSalary: 88_000_000, rate: 0.165, label: "총급여 8,800만원 이하 (간이 16.5%)" },
  { maxTotalSalary: 150_000_000, rate: 0.264, label: "총급여 1.5억원 이하 (간이 26.4%)" },
  { maxTotalSalary: null, rate: 0.385, label: "총급여 1.5억원 초과 (간이 38.5%)" },
];

export function resolveMarginalRate(totalSalary: number): {
  rate: number;
  label: string;
} {
  for (const bracket of MARGINAL_RATE_BRACKETS) {
    if (bracket.maxTotalSalary == null || totalSalary <= bracket.maxTotalSalary) {
      return { rate: bracket.rate, label: bracket.label };
    }
  }
  return { rate: 0.385, label: "총급여 1.5억원 초과 (간이 38.5%)" };
}

export function resolvePensionCreditRate(totalSalary: number | null): {
  rate: number;
  label: string;
} {
  if (totalSalary != null && totalSalary <= PENSION_CREDIT_RATE_THRESHOLD) {
    return {
      rate: PENSION_CREDIT_RATE_LOW,
      label: "총급여 5,500만원 이하 (16.5%, 지방소득세 포함)",
    };
  }
  return {
    rate: PENSION_CREDIT_RATE_HIGH,
    label: "총급여 5,500만원 초과 또는 미입력 (13.2%, 지방소득세 포함)",
  };
}

export interface TaxSavingSimulationInput {
  totalSalary: number | null;
  /** 카드 예상 소득공제액 (getTaxCardTracker의 expected_deduction). */
  cardExpectedDeduction: Decimal.Value;
  /** 연금저축·IRP 연간 납입 예정 총액 (기납입 포함). */
  pensionContribution: Decimal.Value;
  /** ISA 만기 → 연금계좌 전환 예정액. */
  isaConversionAmount: Decimal.Value;
}

export interface TaxSavingSimulation {
  card: {
    expectedDeduction: Decimal;
    marginalRate: number | null;
    marginalRateLabel: string | null;
    saving: Decimal | null;
  };
  pension: {
    contribution: Decimal;
    creditRate: number;
    creditRateLabel: string;
    eligible: Decimal;
    baseLimit: Decimal;
    isaBonusLimit: Decimal;
    totalLimit: Decimal;
    credit: Decimal;
  };
  totalSaving: Decimal | null;
  /** 총급여 미입력 등 일부 항목을 계산하지 못한 이유. */
  warnings: string[];
  assumptions: string[];
}

function toNonNegative(value: Decimal.Value): Decimal {
  const parsed = new Decimal(value);
  if (!parsed.isFinite() || parsed.lte(0)) {
    return new Decimal(0);
  }
  return parsed;
}

/**
 * 3요소 통합 절세액을 계산한다 (순수 함수, 원금 입력 변형 없음).
 * - 카드: floor(소득공제액 × 간이 한계세율). 총급여 미입력 시 null.
 * - 연금: 전환납입액을 합산한 뒤 (기본 900만 + 전환액 10%·최대 300만) 한도로 캡하고
 *   세액공제율을 곱한다. 전환액 자체도 연금 납입으로 합산한다.
 */
export function computeTaxSavingSimulation(
  input: TaxSavingSimulationInput,
): TaxSavingSimulation {
  const cardDeduction = toNonNegative(input.cardExpectedDeduction);
  const pensionContribution = toNonNegative(input.pensionContribution);
  const isaConversion = toNonNegative(input.isaConversionAmount);

  const warnings: string[] = [];
  let cardSaving: Decimal | null = null;
  let marginalRate: number | null = null;
  let marginalRateLabel: string | null = null;

  if (input.totalSalary == null || input.totalSalary <= 0) {
    warnings.push("NO_SALARY");
  } else {
    const resolved = resolveMarginalRate(input.totalSalary);
    marginalRate = resolved.rate;
    marginalRateLabel = resolved.label;
    cardSaving = cardDeduction.mul(resolved.rate).floor();
  }

  const isaBonusLimit = Decimal.min(
    isaConversion.mul(ISA_CONVERSION_BONUS_RATE).floor(),
    ISA_CONVERSION_BONUS_CAP,
  );
  const baseLimit = new Decimal(PENSION_CREDIT_LIMIT);
  const totalLimit = baseLimit.plus(isaBonusLimit);
  const eligible = Decimal.min(pensionContribution.plus(isaConversion), totalLimit);

  const creditRateInfo = resolvePensionCreditRate(input.totalSalary);
  const pensionCredit = eligible.mul(creditRateInfo.rate).floor();

  if (eligible.isZero()) {
    warnings.push("NO_PENSION_INPUT");
  }

  const totalSaving =
    cardSaving == null ? null : cardSaving.plus(pensionCredit);

  return {
    card: {
      expectedDeduction: cardDeduction,
      marginalRate,
      marginalRateLabel,
      saving: cardSaving,
    },
    pension: {
      contribution: pensionContribution,
      creditRate: creditRateInfo.rate,
      creditRateLabel: creditRateInfo.label,
      eligible,
      baseLimit,
      isaBonusLimit,
      totalLimit,
      credit: pensionCredit,
    },
    totalSaving,
    warnings,
    assumptions: [
      "카드 절세액은 소득공제액에 총급여 기준 간이 한계세율을 곱한 추정치다 (과세표준 기준 아님).",
      "연금 세액공제율은 총급여 5,500만원 이하 16.5%, 초과 13.2% (지방소득세 포함) 단순화다.",
      "연금 한도는 연금저축·IRP 합산 900만원, ISA 전환분은 전환액의 10%(최대 300만원)만큼 한도가 늘어난다.",
      "ISA 전환액은 연금 납입액에 합산된다.",
    ],
  };
}

export interface TaxSavingSimulationDbInput {
  year: number;
  /** 연금 납입 예정 총액. 생략 시 해당 연도 연금계좌 기납입 합계. */
  pensionContribution?: Decimal.Value | null;
  /** ISA 전환 예정액. 생략 시 0원. */
  isaConversionAmount?: Decimal.Value | null;
}

export type TaxSavingSimulationDbResult = TaxSavingSimulation & {
  year: number;
  totalSalary: number | null;
  pensionContributedSoFar: Decimal;
  isaConversionApplied: Decimal;
};

type DbClient = PrismaClient | Prisma.TransactionClient;

const PENSION_ACCOUNT_CODES = ["IRP", "PENSION_SAVINGS"] as const;

/**
 * DB에서 카드 집계 + 연금 기납입액을 읽어 시뮬레이션을 만든다.
 * 연금 한도 잔여가 아니라 기납입 합계를 기본값으로 쓰는 이유: 시뮬레이터 입력은
 * "연간 납입 예정 총액"이라 사용자가 추가 납입 계획을 더해 조정하기 쉽기 때문이다.
 */
export async function getTaxSavingSimulation(
  db: DbClient,
  input: TaxSavingSimulationDbInput,
): Promise<TaxSavingSimulationDbResult> {
  const tracker = await getTaxCardTracker(db, input.year);

  const yearlyLimits = await db.accountYearlyLimit.findMany({
    where: { year: input.year },
    include: { account: { include: { account_type: true } } },
  });

  let contributedSoFar = new Decimal(0);
  for (const row of yearlyLimits) {
    const code = row.account?.account_type?.code as string | undefined;
    if (
      code != null &&
      (PENSION_ACCOUNT_CODES as readonly string[]).includes(code)
    ) {
      contributedSoFar = contributedSoFar.plus(new Decimal(row.contributed_amount ?? 0));
    }
  }

  const pensionContribution =
    input.pensionContribution == null
      ? contributedSoFar
      : toNonNegative(input.pensionContribution);
  const isaConversionApplied =
    input.isaConversionAmount == null
      ? new Decimal(0)
      : toNonNegative(input.isaConversionAmount);

  const simulation = computeTaxSavingSimulation({
    totalSalary: tracker.total_salary,
    cardExpectedDeduction: tracker.expected_deduction,
    pensionContribution,
    isaConversionAmount: isaConversionApplied,
  });

  return {
    ...simulation,
    year: input.year,
    totalSalary: tracker.total_salary,
    pensionContributedSoFar: contributedSoFar,
    isaConversionApplied,
  };
}
