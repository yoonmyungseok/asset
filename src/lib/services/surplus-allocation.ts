import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import Decimal from "decimal.js";

import {
  isIsaAccountType,
  isPensionTaxCreditAccountType,
} from "@/lib/constants/account-types";
import { toDecimal } from "@/lib/decimal";
import { getAccountTotalValue } from "@/lib/services/core";
import { sumExpensesForRecentMonths } from "@/lib/services/dashboard-insights";

type DbClient = PrismaClient | Prisma.TransactionClient;

/** 비상금 목표 개월수 (M3-3 결정사항) */
export const EMERGENCY_TARGET_MONTHS = 6;

/** 고금리 부채 기준 연 금리(%) — 이상이면 우선 상환 대상 (M3-3 결정사항) */
export const HIGH_INTEREST_ANNUAL_RATE_PERCENT = new Decimal(7);

export type SurplusDebtInput = {
  key: string;
  /** 부채 잔액 */
  balance: Decimal;
  /** 연 금리(%). null이면 금리 정보 없음 */
  annualRatePercent: Decimal | null;
  /** 일반 카드대금(신용카드 결제 예정액)이면 true — 고금리 상환 대상에서 제외 */
  isCardBalance?: boolean;
};

export type SurplusAllocationInput = {
  /** 월 총수입 */
  income: Decimal;
  /** M3-2 실소비 (`computeNetExpenseBreakdown`의 `net_expense`) */
  netExpense: Decimal;
  /** 비상금(현금성 자산 합계) */
  emergencyFund: Decimal;
  /** 월평균 지출 (비상금 목표 산정 기준) */
  avgMonthlyExpense: Decimal;
  debts: SurplusDebtInput[];
  /** 연금 세액공제 한도 잔여. null이면 데이터 없음(M4-1 미정비 등) */
  pensionRemaining: Decimal | null;
  /** ISA 납입 한도 잔여. null이면 데이터 없음 */
  isaRemaining: Decimal | null;
};

export type SurplusDebtAllocation = {
  key: string;
  balance: Decimal;
  annualRatePercent: Decimal | null;
  allocated: Decimal;
  /** 미배분 사유. null이면 배분됨(전액 또는 일부) */
  skippedReason: string | null;
  /** 일반 카드대금 여부 — 고금리 상환 대상이 아님 */
  isCardBalance: boolean;
};

export type SurplusAllocation = {
  /** 잉여금 = 수입 − 실소비. 음수면 적자이며 전 단계 배분은 0원 */
  surplus: Decimal;
  emergency: {
    target: Decimal;
    shortfall: Decimal;
    allocated: Decimal;
    skippedReason: string | null;
  };
  debts: {
    allocated: Decimal;
    items: SurplusDebtAllocation[];
  };
  pension: {
    remaining: Decimal | null;
    allocated: Decimal;
    skippedReason: string | null;
  };
  isa: {
    remaining: Decimal | null;
    allocated: Decimal;
    skippedReason: string | null;
  };
  general: {
    allocated: Decimal;
  };
};

/**
 * 월 잉여금을 우선순위에 따라 배분한다.
 * 순서: 비상금(목표 6개월분 부족분) → 고금리(연 7% 이상) 부채 → 연금 세액공제 한도 → ISA 한도 → 일반 투자.
 * - 잉여금은 실소비 기준(`income − netExpense`)이며, 0 이하면 전 단계 0원이다.
 * - 한도·계좌 데이터가 없으면 해당 단계를 건너뛰고 사유를 남긴다.
 * - 연말정산 카드 공제는 결제 총액 기준이므로 이 함수와 무관하다.
 */
export function computeSurplusAllocation(
  input: SurplusAllocationInput,
): SurplusAllocation {
  const surplus = input.income.minus(input.netExpense);
  let rest = Decimal.max(0, surplus);
  const noSurplus = rest.lte(0);

  const target = Decimal.max(0, input.avgMonthlyExpense).times(
    EMERGENCY_TARGET_MONTHS,
  );
  const shortfall = Decimal.max(0, target.minus(input.emergencyFund));
  const emergencyAllocated = noSurplus
    ? new Decimal(0)
    : Decimal.min(shortfall, rest);
  rest = rest.minus(emergencyAllocated);

  const rankedDebts = [...input.debts].sort((a, b) => {
    const cardA = a.isCardBalance === true ? 1 : 0;
    const cardB = b.isCardBalance === true ? 1 : 0;
    if (cardA !== cardB) {
      return cardA - cardB;
    }
    const rateA = a.annualRatePercent ?? new Decimal(-1);
    const rateB = b.annualRatePercent ?? new Decimal(-1);
    const byRate = rateB.comparedTo(rateA);
    if (byRate !== 0) {
      return byRate;
    }
    return b.balance.comparedTo(a.balance);
  });

  const debtItems: SurplusDebtAllocation[] = [];
  let debtsAllocated = new Decimal(0);
  for (const debt of rankedDebts) {
    const isCardBalance = debt.isCardBalance === true;
    if (isCardBalance) {
      debtItems.push({
        key: debt.key,
        balance: debt.balance,
        annualRatePercent: debt.annualRatePercent,
        allocated: new Decimal(0),
        skippedReason: "CARD_BALANCE",
        isCardBalance: true,
      });
      continue;
    }
    if (debt.annualRatePercent === null) {
      debtItems.push({
        key: debt.key,
        balance: debt.balance,
        annualRatePercent: null,
        allocated: new Decimal(0),
        skippedReason: "NO_RATE",
        isCardBalance: false,
      });
      continue;
    }
    if (debt.annualRatePercent.lt(HIGH_INTEREST_ANNUAL_RATE_PERCENT)) {
      debtItems.push({
        key: debt.key,
        balance: debt.balance,
        annualRatePercent: debt.annualRatePercent,
        allocated: new Decimal(0),
        skippedReason: "BELOW_THRESHOLD",
        isCardBalance: false,
      });
      continue;
    }
    if (debt.balance.lte(0)) {
      debtItems.push({
        key: debt.key,
        balance: debt.balance,
        annualRatePercent: debt.annualRatePercent,
        allocated: new Decimal(0),
        skippedReason: "NO_BALANCE",
        isCardBalance: false,
      });
      continue;
    }
    if (noSurplus || rest.lte(0)) {
      debtItems.push({
        key: debt.key,
        balance: debt.balance,
        annualRatePercent: debt.annualRatePercent,
        allocated: new Decimal(0),
        skippedReason: noSurplus ? "NO_SURPLUS" : "NO_SURPLUS_LEFT",
        isCardBalance: false,
      });
      continue;
    }
    const allocated = Decimal.min(debt.balance, rest);
    rest = rest.minus(allocated);
    debtsAllocated = debtsAllocated.plus(allocated);
    debtItems.push({
      key: debt.key,
      balance: debt.balance,
      annualRatePercent: debt.annualRatePercent,
      allocated,
      skippedReason: null,
      isCardBalance: false,
    });
  }

  const restBeforePension = rest;
  const pensionRemaining =
    input.pensionRemaining === null
      ? null
      : Decimal.max(0, input.pensionRemaining);
  const pensionAllocated =
    noSurplus || rest.lte(0)
      ? new Decimal(0)
      : Decimal.min(pensionRemaining ?? new Decimal(0), rest);
  if (!pensionAllocated.isZero()) {
    rest = rest.minus(pensionAllocated);
  }

  const restBeforeIsa = rest;
  const isaRemaining =
    input.isaRemaining === null ? null : Decimal.max(0, input.isaRemaining);
  const isaAllocated =
    noSurplus || rest.lte(0)
      ? new Decimal(0)
      : Decimal.min(isaRemaining ?? new Decimal(0), rest);
  if (!isaAllocated.isZero()) {
    rest = rest.minus(isaAllocated);
  }

  return {
    surplus,
    emergency: {
      target,
      shortfall,
      allocated: emergencyAllocated,
      skippedReason: noSurplus
        ? "NO_SURPLUS"
        : shortfall.isZero()
          ? "NO_SHORTFALL"
          : null,
    },
    debts: {
      allocated: debtsAllocated,
      items: debtItems,
    },
    pension: {
      remaining: pensionRemaining,
      allocated: pensionAllocated,
      skippedReason: noSurplus
        ? "NO_SURPLUS"
        : input.pensionRemaining === null
          ? "NO_DATA"
          : (pensionRemaining ?? new Decimal(0)).isZero()
            ? "NO_LIMIT_LEFT"
            : restBeforePension.lte(0)
              ? "NO_SURPLUS_LEFT"
              : null,
    },
    isa: {
      remaining: isaRemaining,
      allocated: isaAllocated,
      skippedReason: noSurplus
        ? "NO_SURPLUS"
        : input.isaRemaining === null
          ? "NO_DATA"
          : (isaRemaining ?? new Decimal(0)).isZero()
            ? "NO_LIMIT_LEFT"
            : restBeforeIsa.lte(0)
              ? "NO_SURPLUS_LEFT"
              : null,
    },
    general: {
      allocated: rest,
    },
  };
}

/**
 * 일반 카드대금(CARD_BALANCE) 항목의 건수·잔액 합계를 집계한다.
 * 카드 이름·식별자는 포함하지 않으므로 서술·AI 브리핑 등 비식별 집계에 그대로 쓸 수 있다.
 */
export function summarizeCardBalances(
  items: Pick<SurplusDebtAllocation, "balance" | "skippedReason" | "isCardBalance">[],
): { total: Decimal; count: number } {
  const cardBalances = items.filter(
    (item) => item.isCardBalance === true || item.skippedReason === "CARD_BALANCE",
  );
  return {
    total: cardBalances.reduce(
      (sum, item) => sum.plus(item.balance),
      new Decimal(0),
    ),
    count: cardBalances.length,
  };
}

export type MonthlySurplusAllocationResult = SurplusAllocation & {
  emergency_target_months: number;
  high_interest_rate_threshold: Decimal;
  emergency_fund: Decimal;
  avg_monthly_expense: Decimal;
};

/**
 * 지정 연·월의 계좌·부채·연간 한도 데이터를 조회해 월 잉여금 배분 결과를 산출한다.
 * - 비상금: 활성 현금성 계좌(`category = "cash"`) 평가액 합계
 * - 월평균 지출: 해당 월 포함 최근 6개월 지출 합계 ÷ 6
 * - 부채: 활성 부채 전체. 일반 카드대금(`type = "credit_card"` 또는 연결된 신용카드가 있는 부채)은
 *   고금리 상환 대상에서 제외하고 `CARD_BALANCE`로 분류한다. 그 외 금리 null 부채는 `NO_RATE`로 분류한다.
 * - 연금·ISA 한도: 해당 연도 `account_yearly_limits` 중 `contribution_limit > 0` 행의 잔여 합계.
 *   해당 계좌나 연도 한도 행이 없으면 `null`(NO_DATA)로 전달한다.
 */
export async function getMonthlySurplusAllocation(
  db: DbClient,
  year: number,
  month: number,
  income: Decimal,
  netExpense: Decimal,
): Promise<MonthlySurplusAllocationResult> {
  const cashAccounts = await db.account.findMany({
    where: {
      is_active: true,
      account_type: { category: "cash" },
    },
    include: { account_type: true },
  });

  let emergencyFund = new Decimal(0);
  for (const account of cashAccounts) {
    const value = await getAccountTotalValue(db, account);
    emergencyFund = emergencyFund.plus(value);
  }

  const refDate = new Date(year, month - 1, 1);
  const recentExpenseSum = await sumExpensesForRecentMonths(
    db,
    EMERGENCY_TARGET_MONTHS,
    refDate,
  );
  const avgMonthlyExpense = recentExpenseSum.div(EMERGENCY_TARGET_MONTHS);

  const liabilities = await db.liability.findMany({
    where: { is_active: true },
    orderBy: { id: "asc" },
    include: { linked_cards: { where: { is_active: true }, select: { id: true } } },
  });
  const debts: SurplusDebtInput[] = liabilities.map((liability) => {
    const isCardBalance =
      liability.type?.toLowerCase() === "credit_card" ||
      (liability.linked_cards?.length ?? 0) > 0;
    return {
      key: liability.name,
      balance: toDecimal(liability.current_balance),
      annualRatePercent:
        liability.interest_rate == null ? null : toDecimal(liability.interest_rate),
      isCardBalance,
    };
  });

  const yearlyLimits = await db.accountYearlyLimit.findMany({
    where: {
      year,
      account: { is_active: true },
    },
    include: {
      account: {
        include: { account_type: true },
      },
    },
  });

  let pensionHasLimit = false;
  let pensionRemainingSum = new Decimal(0);
  let isaHasLimit = false;
  let isaRemainingSum = new Decimal(0);

  for (const row of yearlyLimits) {
    const limit = toDecimal(row.contribution_limit);
    if (limit.lte(0)) {
      continue;
    }
    const remaining = Decimal.max(0, limit.minus(toDecimal(row.contributed_amount)));
    const code = row.account.account_type.code;
    if (isPensionTaxCreditAccountType(code)) {
      pensionHasLimit = true;
      pensionRemainingSum = pensionRemainingSum.plus(remaining);
    } else if (isIsaAccountType(code)) {
      isaHasLimit = true;
      isaRemainingSum = isaRemainingSum.plus(remaining);
    }
  }

  const allocation = computeSurplusAllocation({
    income,
    netExpense,
    emergencyFund,
    avgMonthlyExpense,
    debts,
    pensionRemaining: pensionHasLimit ? pensionRemainingSum : null,
    isaRemaining: isaHasLimit ? isaRemainingSum : null,
  });

  return {
    ...allocation,
    emergency_target_months: EMERGENCY_TARGET_MONTHS,
    high_interest_rate_threshold: HIGH_INTEREST_ANNUAL_RATE_PERCENT,
    emergency_fund: emergencyFund,
    avg_monthly_expense: avgMonthlyExpense,
  };
}
