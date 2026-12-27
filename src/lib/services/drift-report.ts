import type { Prisma, PrismaClient } from "@prisma/client";
import Decimal from "decimal.js";

import { toDecimal } from "@/lib/decimal";
import { getAccountTotalValue } from "@/lib/services/core";
import { holdingMarketValue, parseMetadata } from "@/lib/utils";

type DbClient = PrismaClient | Prisma.TransactionClient;

/**
 * 위험자산 분류 기준(M4-3 결정사항): 앱 DB에 상품별 위험등급이 없으므로
 * 보유 종목 평가액 합계를 위험자산, 예수금(`cash_balance`)을 안전자산으로 둔다.
 * 채권형 펀드 등 보유 종목에 안전자산이 섞여 있으면 위험 비중이 과대 산출되므로
 * `risky_value`·`safe_value` 근거 수치를 함께 반환하고, 70% 초과 판단은
 * DC·IRP 계좌(`DC_PENSION`·`IRP`)에만 적용한다.
 */
export const RISK_BASIS_NOTE =
  "위험자산 = 보유 종목 평가액 합계, 안전자산 = 예수금 (상품별 위험등급 미보관 기준)";

export const RISK_LIMIT_PERCENT = new Decimal(70);

export const ISA_MATURITY_KEY = "isa_maturity_date";

export type DriftYearlyLimit = {
  contribution_limit: Decimal.Value;
  contributed_amount: Decimal.Value;
};

export type DriftAccountInput = {
  account_id: number;
  account_name: string;
  account_type_code: string;
  target_weight_percent: Decimal.Value;
  tolerance_band_percent: Decimal.Value;
  /** 평가액 (보유 종목 시가 + 예수금). M4-2와 같은 목표 설정 계좌 집합이 분모다. */
  current_value: Decimal.Value;
  /** 위험자산 평가액 (보유 종목 시가 합계). */
  risky_value: Decimal.Value;
  /** 안전자산 (예수금). */
  safe_value: Decimal.Value;
  yearly_limit: DriftYearlyLimit | null;
  /** ISA 만기일(YYYY-MM-DD). DB에 없으면 null. */
  isa_maturity_date: string | null;
};

export type DriftAccountResult = DriftAccountInput & {
  target_weight_percent: Decimal;
  tolerance_band_percent: Decimal;
  current_value: Decimal;
  risky_value: Decimal;
  safe_value: Decimal;
  /** 현재 비중 = current ÷ 목표 설정 계좌 합계 × 100 (합계 0이면 null). */
  current_weight_percent: Decimal | null;
  /** drift = 현재 비중 − 목표 비중 (%p, 비중 산출 불가면 null). */
  drift_pp: Decimal | null;
  /** |drift| > 허용 밴드 (비중 산출 불가면 null). */
  is_out_of_band: boolean | null;
  /** 위험자산 비중 = risky ÷ current × 100 (current 0이면 null). */
  risky_ratio_percent: Decimal | null;
  /** DC·IRP에서 위험자산 비중 70% 초과 (대상 외·산출 불가면 null). */
  risk_breach_70: boolean | null;
  /** 연간 납입 잔여 = 한도 − 납입 (한도 행이 없거나 한도 0이면 null). */
  limit_remaining: Decimal | null;
};

export type DriftReport = {
  year: number;
  items: DriftAccountResult[];
  /** 목표 설정 계좌 평가액 합계 (비중 분모). */
  total_value: Decimal;
  account_count: number;
  out_of_band_count: number;
  risk_breach_count: number;
};

function toPercent(value: Decimal, total: Decimal): Decimal | null {
  if (total.isZero()) {
    return null;
  }
  return value.div(total).times(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

function isRiskRegulated(code: string): boolean {
  return code === "DC_PENSION" || code === "IRP";
}

/**
 * 목표 대비 드리프트·70% 규제·납입 잔여·ISA 만기를 계산한다 (순수 함수).
 * 입력은 목표가 설정된 활성 계좌들이며, 합계 100% 여부와 무관하게 동작한다.
 */
export function computeDriftReport(
  year: number,
  inputs: DriftAccountInput[],
): DriftReport {
  const total = inputs.reduce(
    (sum, input) => sum.plus(toDecimal(input.current_value)),
    new Decimal(0),
  );

  const items: DriftAccountResult[] = inputs.map((input) => {
    const target = toDecimal(input.target_weight_percent);
    const band = toDecimal(input.tolerance_band_percent);
    const current = toDecimal(input.current_value);

    const weight = toPercent(current, total);
    const drift = weight === null ? null : weight.minus(target);
    const isOutOfBand = drift === null ? null : drift.abs().gt(band);

    const risky = toDecimal(input.risky_value);
    const riskyRatio = toPercent(risky, current);
    const regulated = isRiskRegulated(input.account_type_code);
    // 규제 한도는 표시 반올림과 무관하게 정확한 값으로 판정한다.
    const breach =
      regulated && !current.isZero()
        ? risky.div(current).times(100).gt(RISK_LIMIT_PERCENT)
        : null;

    let remaining: Decimal | null = null;
    if (input.yearly_limit) {
      const limit = toDecimal(input.yearly_limit.contribution_limit);
      if (limit.gt(0)) {
        remaining = limit.minus(toDecimal(input.yearly_limit.contributed_amount));
      }
    }

    return {
      ...input,
      target_weight_percent: target,
      tolerance_band_percent: band,
      current_value: current,
      risky_value: risky,
      safe_value: toDecimal(input.safe_value),
      current_weight_percent: weight,
      drift_pp: drift,
      is_out_of_band: isOutOfBand,
      risky_ratio_percent: riskyRatio,
      risk_breach_70: breach,
      limit_remaining: remaining,
    };
  });

  items.sort((a, b) => {
    const byDrift = (b.drift_pp?.abs() ?? new Decimal(-1)).comparedTo(
      a.drift_pp?.abs() ?? new Decimal(-1),
    );
    if (byDrift !== 0) {
      return byDrift;
    }
    return a.account_name.localeCompare(b.account_name, "ko");
  });

  return {
    year,
    items,
    total_value: total,
    account_count: items.length,
    out_of_band_count: items.filter((item) => item.is_out_of_band === true).length,
    risk_breach_count: items.filter((item) => item.risk_breach_70 === true).length,
  };
}

/**
 * DB에서 목표 설정 활성 계좌들을 읽어 드리프트 보고서를 만든다.
 * 목표 행이 하나도 없으면 null (M4-2 summary와 같은 NO_DATA 기준).
 */
export async function getDriftReport(
  db: DbClient,
  year: number,
): Promise<DriftReport | null> {
  const rows = await db.accountTargetAllocation.findMany({
    where: { account: { is_active: true } },
    include: {
      account: { include: { account_type: true, yearly_limits: true } },
    },
  });
  if (rows.length === 0) {
    return null;
  }

  const inputs: DriftAccountInput[] = [];
  for (const row of rows) {
    const { account } = row;
    const current = await getAccountTotalValue(db, account);
    let risky = new Decimal(0);
    if (account.account_type.category === "pension") {
      const holdings = await db.holding.findMany({
        where: { account_id: account.id, quantity: { gt: 0 } },
      });
      risky = holdings.reduce(
        (sum, holding) => sum.plus(holdingMarketValue(holding)),
        new Decimal(0),
      );
    }
    const safe = toDecimal(account.cash_balance);
    const limit = account.yearly_limits.find((entry) => entry.year === year) ?? null;
    const metadata = parseMetadata(account.metadata_json);
    const maturity = metadata[ISA_MATURITY_KEY];
    inputs.push({
      account_id: account.id,
      account_name: account.name,
      account_type_code: account.account_type.code,
      target_weight_percent: row.target_weight_percent,
      tolerance_band_percent: row.tolerance_band_percent,
      current_value: current,
      risky_value: risky,
      safe_value: safe,
      yearly_limit: limit
        ? {
            contribution_limit: limit.contribution_limit,
            contributed_amount: limit.contributed_amount,
          }
        : null,
      isa_maturity_date: typeof maturity === "string" ? maturity : null,
    });
  }

  return computeDriftReport(year, inputs);
}
