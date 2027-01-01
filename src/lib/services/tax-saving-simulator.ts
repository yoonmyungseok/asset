import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import Decimal from "decimal.js";

import {
  IRP_ACCOUNT_TYPE_CODE,
  PENSION_SAVINGS_ACCOUNT_TYPE_CODE,
  PRODUCTIVE_ISA_ACCOUNT_TYPE_CODE,
} from "@/lib/constants/account-types";
import { getTaxCardTracker } from "@/lib/services/tax-card-tracker";

/**
 * M5-1 통합 절세 시뮬레이터 (순수 함수 + DB 조회).
 *
 * 한 화면에 묶어 보여줄 4요소:
 * 1) 카드 소득공제 → 절세액 환산 (소득공제액 × 간이 한계세율)
 * 2) 연금계좌(연금저축 600만 / IRP·DC 합산 900만) 세액공제
 *    - 2027-01-01 시행 소득세법 제59조의3 제1항: 청년(만 15~34세, 군 복무 최대 6년 미산입)의
 *      퇴직연금계좌(IRP·DC 본인 추가납입) 납입액은 소득과 무관하게 16.5%(지방세 포함) 적용.
 *      순수 연금저축은 기존 소득 기준(총급여 5,500만 이하 16.5% / 초과 13.2%) 유지.
 * 3) ISA 만기 → 연금 전환 추가 한도 (전환액 10%, 최대 300만)
 * 4) 생산적금융 ISA 청년 소득공제 (2027-01-01 시행 조특법 제91조의29):
 *    만 15~34세(군 복무 가산)·총급여 7,500만원 이하 청년은 연간 납입액의 10%(연 최대 200만원) 소득공제.
 *
 * 전부 참고용 추정치다. 실제 세액은 과세표준·종합소득·부양가족·시행령 세부 요건 등으로
 * 달라지므로 화면에 "참고용 추정치" 문구를 반드시 함께 둔다.
 */

/** 연금저축 단독 세액공제 한도. */
export const PENSION_SAVINGS_LIMIT = 6_000_000;

/** 연금 세액공제 합산 한도 (연금저축 + IRP·DC 합산). */
export const PENSION_CREDIT_LIMIT = 9_000_000;

/** ISA 전환 추가 한도: 전환액의 10%, 최대 300만원. */
export const ISA_CONVERSION_BONUS_RATE = 0.1;
export const ISA_CONVERSION_BONUS_CAP = 3_000_000;

/** 총급여 기준 연금 세액공제율 (지방소득세 포함). */
export const PENSION_CREDIT_RATE_LOW = 0.165;
export const PENSION_CREDIT_RATE_HIGH = 0.132;
export const PENSION_CREDIT_RATE_THRESHOLD = 55_000_000;

/** 생산적금융 ISA 청년 소득공제 기준 (조특법 제91조의29, 2027-01-01 시행). */
export const PRODUCTIVE_ISA_YOUTH_SALARY_LIMIT = 75_000_000;
export const PRODUCTIVE_ISA_DEDUCTION_RATE = 0.1;
export const PRODUCTIVE_ISA_DEDUCTION_CAP = 2_000_000;

export type ProductiveIsaIneligibleReason =
  | "NOT_YOUTH"
  | "NO_SALARY"
  | "OVER_SALARY_75M"
  | "NO_CONTRIBUTION";

export interface MarginalBracket {
  maxTotalSalary: number | null;
  rate: number;
  label: string;
}

/**
 * 소득공제 → 절세액 환산용 간이 한계세율 (총급여 기준, 지방소득세 10% 가산).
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

/** 퇴직연금(IRP·DC 본인 추가납입) 세액공제율. 청년(만 15~34세, 군 복무 가산)은 소득 무관 16.5%. */
export function resolveIrpCreditRate(
  totalSalary: number | null,
  isYouth: boolean,
): {
  rate: number;
  label: string;
} {
  if (isYouth) {
    return {
      rate: PENSION_CREDIT_RATE_LOW,
      label: "청년 퇴직연금(IRP·DC) 우대 (소득 무관 16.5%, 지방소득세 포함)",
    };
  }
  return resolvePensionCreditRate(totalSalary);
}

export interface TaxSavingSimulationInput {
  totalSalary: number | null;
  /** 카드 예상 소득공제액 (getTaxCardTracker의 expected_deduction). */
  cardExpectedDeduction: Decimal.Value;
  /**
   * 레거시 단일 연금 납입 예정 총액 (하위 호환용).
   * `pensionSavingsContribution`·`irpContribution`이 모두 생략된 경우에만 사용한다.
   */
  pensionContribution?: Decimal.Value;
  /** 연금저축 연간 납입 예정액 (단독 한도 600만원). */
  pensionSavingsContribution?: Decimal.Value;
  /** IRP·DC 본인 추가납입 연간 예정액 (합산 한도 900만원, 청년 16.5% 우대 대상). */
  irpContribution?: Decimal.Value;
  /** ISA 만기 → 연금계좌 전환 예정액. */
  isaConversionAmount: Decimal.Value;
  /** 생산적금융 ISA 연간 납입 예정액 (청년·총급여 7,500만 이하 10%, 최대 200만원 소득공제). */
  productiveIsaContribution?: Decimal.Value;
  /** 만 15~34세(군 복무 최대 6년 미산입) 청년 세제 우대 대상 여부. */
  isYouth?: boolean;
}

export interface TaxSavingSimulation {
  isYouth: boolean;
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
    savings: {
      contribution: Decimal;
      limit: Decimal;
      eligible: Decimal;
      creditRate: number;
      credit: Decimal;
    };
    irp: {
      contribution: Decimal;
      eligible: Decimal;
      creditRate: number;
      creditRateLabel: string;
      credit: Decimal;
    };
  };
  productiveIsa: {
    contribution: Decimal;
    eligible: boolean;
    deductionLimit: Decimal;
    deduction: Decimal;
    marginalRate: number | null;
    saving: Decimal | null;
    ineligibleReason: ProductiveIsaIneligibleReason | null;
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
 * 4요소 통합 절세액을 계산한다 (순수 함수, 입력 변형 없음).
 * - 카드: floor(소득공제액 × 간이 한계세율). 총급여 미입력 시 null.
 * - 연금: 연금저축(600만 캡)과 IRP·DC(합산 900만)를 구분 계산한다.
 *   청년(isYouth=true)은 IRP·DC 납입분에 16.5%를 적용하며, 합산 900만 한도 내 IRP를 우선 배정한다.
 *   ISA 전환분은 기본 잔여 한도 및 추가 한도(전환액 10%, 최대 300만)에 합산한다.
 * - 생산적금융 ISA: 청년이고 총급여 7,500만원 이하인 경우 납입액의 10%(최대 200만)에 간이 한계세율을 곱한다.
 */
export function computeTaxSavingSimulation(
  input: TaxSavingSimulationInput,
): TaxSavingSimulation {
  const isYouth = Boolean(input.isYouth);
  const cardDeduction = toNonNegative(input.cardExpectedDeduction);
  const isaConversion = toNonNegative(input.isaConversionAmount);
  const productiveIsaContribution = toNonNegative(
    input.productiveIsaContribution ?? 0,
  );

  const hasSplitInputs =
    input.pensionSavingsContribution != null || input.irpContribution != null;
  const savingsContribution = hasSplitInputs
    ? toNonNegative(input.pensionSavingsContribution ?? 0)
    : new Decimal(0);
  const irpContribution = hasSplitInputs
    ? toNonNegative(input.irpContribution ?? 0)
    : toNonNegative(input.pensionContribution ?? 0);
  const totalPensionContribution = savingsContribution.plus(irpContribution);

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

  // 연금 세액공제: 연금저축 600만 캡 + 합산 900만 한도 (청년 우대 시 IRP 우선 배정)
  const baseLimit = new Decimal(PENSION_CREDIT_LIMIT);
  const savingsLimit = new Decimal(PENSION_SAVINGS_LIMIT);
  const cappedSavings = Decimal.min(savingsContribution, savingsLimit);

  const eligibleIrp = Decimal.min(irpContribution, baseLimit);
  const remainingBaseAfterIrp = Decimal.max(0, baseLimit.minus(eligibleIrp));
  const eligibleSavings = Decimal.min(cappedSavings, remainingBaseAfterIrp);
  const baseEligible = eligibleIrp.plus(eligibleSavings);

  // ISA 만기 전환분: 기본 잔여 한도 + 보너스 한도(전환액 10%, 최대 300만)
  const isaBonusLimit = Decimal.min(
    isaConversion.mul(ISA_CONVERSION_BONUS_RATE).floor(),
    ISA_CONVERSION_BONUS_CAP,
  );
  const totalLimit = baseLimit.plus(isaBonusLimit);
  const isaRemainingForBase = Decimal.min(
    isaConversion,
    Decimal.max(0, baseLimit.minus(baseEligible)),
  );
  const eligibleIsaBonus = Decimal.min(
    isaConversion.minus(isaRemainingForBase),
    isaBonusLimit,
  );
  const eligibleIsaTotal = isaRemainingForBase.plus(eligibleIsaBonus);
  const eligible = baseEligible.plus(eligibleIsaTotal);

  const savingsRateInfo = resolvePensionCreditRate(input.totalSalary);
  const irpRateInfo = resolveIrpCreditRate(input.totalSalary, isYouth);

  const savingsCredit = eligibleSavings.mul(savingsRateInfo.rate).floor();
  const irpCredit = eligibleIrp.mul(irpRateInfo.rate).floor();
  // ISA 전환분은 전환 입금 계좌 구분이 없으므로 보수적으로 기본 연금 공제율을 적용한다.
  const isaConversionCredit = eligibleIsaTotal.mul(savingsRateInfo.rate).floor();
  const pensionCredit = savingsCredit.plus(irpCredit).plus(isaConversionCredit);

  // 대표 공제율: 단일 공제율이면 그대로, 연금저축(13.2%)과 청년 IRP(16.5%) 혼합 시 유효 공제율
  let representativeCreditRate = savingsRateInfo.rate;
  let representativeCreditRateLabel = savingsRateInfo.label;
  if (isYouth && irpRateInfo.rate !== savingsRateInfo.rate) {
    if (eligibleIrp.gt(0) && eligibleSavings.isZero() && eligibleIsaTotal.isZero()) {
      representativeCreditRate = irpRateInfo.rate;
      representativeCreditRateLabel = irpRateInfo.label;
    } else if (eligibleIrp.gt(0) && eligible.gt(0)) {
      representativeCreditRate = Number(
        pensionCredit.div(eligible).toDecimalPlaces(4).toString(),
      );
      representativeCreditRateLabel =
        "혼합 적용 (청년 IRP 16.5% · 연금저축/전환 13.2%, 지방소득세 포함)";
    }
  }

  if (eligible.isZero()) {
    warnings.push("NO_PENSION_INPUT");
  }

  // 생산적금융 ISA 청년 소득공제 (조특법 제91조의29)
  const productiveIsaDeductionLimit = new Decimal(PRODUCTIVE_ISA_DEDUCTION_CAP);
  let productiveIsaEligible = false;
  let productiveIsaDeduction = new Decimal(0);
  let productiveIsaSaving: Decimal | null = new Decimal(0);
  let productiveIsaIneligibleReason: ProductiveIsaIneligibleReason | null = null;

  if (!isYouth) {
    productiveIsaIneligibleReason = "NOT_YOUTH";
  } else if (input.totalSalary == null || input.totalSalary <= 0 || marginalRate == null) {
    productiveIsaIneligibleReason = "NO_SALARY";
    productiveIsaSaving = null;
  } else if (input.totalSalary > PRODUCTIVE_ISA_YOUTH_SALARY_LIMIT) {
    productiveIsaIneligibleReason = "OVER_SALARY_75M";
  } else if (productiveIsaContribution.isZero()) {
    productiveIsaIneligibleReason = "NO_CONTRIBUTION";
  } else {
    productiveIsaEligible = true;
    productiveIsaDeduction = Decimal.min(
      productiveIsaContribution.mul(PRODUCTIVE_ISA_DEDUCTION_RATE).floor(),
      productiveIsaDeductionLimit,
    );
    productiveIsaSaving = productiveIsaDeduction.mul(marginalRate).floor();
  }

  const totalSaving =
    cardSaving == null
      ? null
      : cardSaving.plus(pensionCredit).plus(productiveIsaSaving ?? 0);

  return {
    isYouth,
    card: {
      expectedDeduction: cardDeduction,
      marginalRate,
      marginalRateLabel,
      saving: cardSaving,
    },
    pension: {
      contribution: totalPensionContribution,
      creditRate: representativeCreditRate,
      creditRateLabel: representativeCreditRateLabel,
      eligible,
      baseLimit,
      isaBonusLimit,
      totalLimit,
      credit: pensionCredit,
      savings: {
        contribution: savingsContribution,
        limit: savingsLimit,
        eligible: eligibleSavings,
        creditRate: savingsRateInfo.rate,
        credit: savingsCredit,
      },
      irp: {
        contribution: irpContribution,
        eligible: eligibleIrp,
        creditRate: irpRateInfo.rate,
        creditRateLabel: irpRateInfo.label,
        credit: irpCredit,
      },
    },
    productiveIsa: {
      contribution: productiveIsaContribution,
      eligible: productiveIsaEligible,
      deductionLimit: productiveIsaDeductionLimit,
      deduction: productiveIsaDeduction,
      marginalRate,
      saving: productiveIsaSaving,
      ineligibleReason: productiveIsaIneligibleReason,
    },
    totalSaving,
    warnings,
    assumptions: [
      "카드·생산적금융 ISA 소득공제 절세액은 소득공제액에 총급여 기준 간이 한계세율을 곱한 추정치다 (과세표준 기준 아님).",
      "연금저축은 연 600만원 한도(총급여 5,500만원 이하 16.5%·초과 13.2%), IRP·DC 합산 한도는 900만원이다.",
      "청년(만 15~34세, 병역 최대 6년 미산입) 체크 시 IRP·DC 납입분은 소득 무관 16.5%(소득세법 제59조의3 제1항)로 계산하고 900만원 한도 내 우선 배정한다.",
      "ISA 만기 전환분은 전환액의 10%(최대 300만원)만큼 한도가 늘어나며, 보수적으로 기본 연금 공제율을 적용한다.",
      "생산적금융 ISA(조특법 제91조의29)는 청년이면서 총급여 7,500만원 이하일 때 납입액의 10%(최대 200만원) 소득공제를 추정 반영한다.",
    ],
  };
}

export interface TaxSavingSimulationDbInput {
  year: number;
  /** 레거시 연금 납입 예정 총액. 분리 필드가 모두 생략된 경우에만 사용한다. */
  pensionContribution?: Decimal.Value | null;
  /** 연금저축 연간 납입 예정액. 생략 시 DB 연금저축 기납입 합계. */
  pensionSavingsContribution?: Decimal.Value | null;
  /** IRP 연간 납입 예정액. 생략 시 DB IRP 기납입 합계. */
  irpContribution?: Decimal.Value | null;
  /** ISA 전환 예정액. 생략 시 0원. */
  isaConversionAmount?: Decimal.Value | null;
  /** 생산적금융 ISA 연간 납입 예정액. 생략 시 DB 생산적금융 ISA 기납입 합계. */
  productiveIsaContribution?: Decimal.Value | null;
  /** 청년 세제 우대 적용 여부. 생략 시 false. */
  isYouth?: boolean | null;
}

export type TaxSavingSimulationDbResult = TaxSavingSimulation & {
  year: number;
  totalSalary: number | null;
  pensionContributedSoFar: Decimal;
  pensionSavingsContributedSoFar: Decimal;
  irpContributedSoFar: Decimal;
  productiveIsaContributedSoFar: Decimal;
  isaConversionApplied: Decimal;
};

type DbClient = PrismaClient | Prisma.TransactionClient;

/**
 * DB에서 카드 집계 + 연금저축·IRP·생산적금융 ISA 기납입액을 읽어 시뮬레이션을 만든다.
 * 사용자가 입력을 생략한 항목은 해당 연도 기납입 합계를 기본값으로 사용한다.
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

  let savingsSoFar = new Decimal(0);
  let irpSoFar = new Decimal(0);
  let productiveIsaSoFar = new Decimal(0);

  for (const row of yearlyLimits) {
    const code = row.account?.account_type?.code as string | undefined;
    const contributed = toNonNegative(row.contributed_amount ?? 0);
    if (code === PENSION_SAVINGS_ACCOUNT_TYPE_CODE) {
      savingsSoFar = savingsSoFar.plus(contributed);
    } else if (code === IRP_ACCOUNT_TYPE_CODE) {
      irpSoFar = irpSoFar.plus(contributed);
    } else if (code === PRODUCTIVE_ISA_ACCOUNT_TYPE_CODE) {
      productiveIsaSoFar = productiveIsaSoFar.plus(contributed);
    }
  }

  const contributedSoFar = savingsSoFar.plus(irpSoFar);

  const hasSplitInput =
    input.pensionSavingsContribution != null || input.irpContribution != null;
  const useLegacySingleInput =
    !hasSplitInput && input.pensionContribution != null;

  const isaConversionApplied =
    input.isaConversionAmount == null
      ? new Decimal(0)
      : toNonNegative(input.isaConversionAmount);

  const productiveIsaInput =
    input.productiveIsaContribution == null
      ? productiveIsaSoFar
      : toNonNegative(input.productiveIsaContribution);

  const simulation = computeTaxSavingSimulation({
    totalSalary: tracker.total_salary,
    cardExpectedDeduction: tracker.expected_deduction,
    ...(useLegacySingleInput
      ? { pensionContribution: toNonNegative(input.pensionContribution!) }
      : {
          pensionSavingsContribution:
            input.pensionSavingsContribution == null
              ? savingsSoFar
              : toNonNegative(input.pensionSavingsContribution),
          irpContribution:
            input.irpContribution == null
              ? irpSoFar
              : toNonNegative(input.irpContribution),
        }),
    isaConversionAmount: isaConversionApplied,
    productiveIsaContribution: productiveIsaInput,
    isYouth: Boolean(input.isYouth),
  });

  return {
    ...simulation,
    year: input.year,
    totalSalary: tracker.total_salary,
    pensionContributedSoFar: contributedSoFar,
    pensionSavingsContributedSoFar: savingsSoFar,
    irpContributedSoFar: irpSoFar,
    productiveIsaContributedSoFar: productiveIsaSoFar,
    isaConversionApplied,
  };
}
