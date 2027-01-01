import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import Decimal from "decimal.js";

import { getTaxCardTracker } from "@/lib/services/tax-card-tracker";

/**
 * M5-2 연말 체크리스트 (10~12월 홈 경고).
 *
 * 한 화면에 묶어 보여줄 3요소:
 * 1) 연금계좌(연금저축·IRP) 세액공제 한도 잔여
 * 2) 카드 25% 시작선 상황 (시작선 미도달 잔여)
 * 3) ISA 연간 납입 잔여
 *
 * 전부 참고용 추정치다. 실제 세액·한도는 과세표준· 상품별
 * 납입 일정에 따라 달라지므로 화면에 "참고용" 문구를 함께 둔다.
 * 10~12월이 아니면 `visible=false` + 빈 목록을 반환해 홈에서 숨긴다.
 */

export const YEAREND_VISIBLE_MONTHS = [10, 11, 12] as const;

/** 연말 시즌(10~12월) 여부. 홈 카드 노출 기준이다. */
export function isYearEndSeason(month: number): boolean {
  return month >= 10 && month <= 12;
}

export type YearEndItemSeverity = "info" | "warning";

export type YearEndItemCode =
  | "PENSION_REMAINING"
  | "PENSION_DONE"
  | "NO_PENSION_DATA"
  | "ISA_REMAINING"
  | "ISA_DONE"
  | "NO_ISA_DATA"
  | "CARD_THRESHOLD"
  | "CARD_OK"
  | "NO_SALARY";

export interface YearEndChecklistItem {
  code: YearEndItemCode;
  severity: YearEndItemSeverity;
  title: string;
  detail: string;
  /** 잔여 금액 (금액형 항목만, 원 단위 Decimal). */
  remaining: Decimal | null;
  /** 홈에서 이동할 앱 경로. */
  actionHref: string;
}

export interface ComputeYearEndChecklistInput {
  year: number;
  month: number;
  totalSalary: number | null;
  cardThreshold: Decimal.Value;
  cardEligibleTotal: Decimal.Value;
  /** `getTaxCardTracker`의 scenario.phase (`salary_required` 등). */
  cardPhase: string;
  cardRemainingToThreshold: Decimal.Value;
  cardRemainingDeductionLimit: Decimal.Value;
  pensionLimit: Decimal.Value;
  pensionContributed: Decimal.Value;
  isaLimit: Decimal.Value;
  isaContributed: Decimal.Value;
}

export interface YearEndChecklist {
  year: number;
  month: number;
  visible: boolean;
  items: YearEndChecklistItem[];
}

function toNonNegative(value: Decimal.Value): Decimal {
  const parsed = new Decimal(value);
  if (!parsed.isFinite() || parsed.lte(0)) {
    return new Decimal(0);
  }
  return parsed;
}

function formatKrw(value: Decimal.Value): string {
  return `${new Decimal(value).floor().toNumber().toLocaleString("ko-KR")}원`;
}

/**
 * 연말 체크리스트를 계산한다 (순수 함수, 입력 변형 없음).
 * - 비시즌(1~9월): 빈 목록 + `visible=false`
 * - 연금·ISA: 한도 행이 없으면 안내 항목, 잔여가 있으면 경고, 소진 시 완료 안내
 * - 카드: 총급여 미입력 시 입력 유도, 시작선 미도달 시 잔여 경고, 그 외는 현황 안내
 */
export function computeYearEndChecklist(
  input: ComputeYearEndChecklistInput,
): YearEndChecklist {
  const { year, month } = input;
  if (!isYearEndSeason(month)) {
    return { year, month, visible: false, items: [] };
  }

  const items: YearEndChecklistItem[] = [];

  const pensionLimit = toNonNegative(input.pensionLimit);
  const pensionContributed = toNonNegative(input.pensionContributed);
  if (pensionLimit.isZero()) {
    items.push({
      code: "NO_PENSION_DATA",
      severity: "info",
      title: "연금계좌 한도 정보 없음",
      detail:
        "연금저축·IRP 한도 행이 없어 잔여를 계산할 수 없습니다. 계좌 개설 후 한도를 등록하세요.",
      remaining: null,
      actionHref: "/investment",
    });
  } else {
    const remaining = pensionLimit.minus(pensionContributed);
    if (remaining.gt(0)) {
      items.push({
        code: "PENSION_REMAINING",
        severity: "warning",
        title: "연금 세액공제 한도 잔여",
        detail: `연내 추가 납입 여력 ${formatKrw(remaining)} (한도 ${formatKrw(pensionLimit)} · 기납입 ${formatKrw(pensionContributed)}). 참고용 추정치다.`,
        remaining,
        actionHref: "/investment",
      });
    } else {
      items.push({
        code: "PENSION_DONE",
        severity: "info",
        title: "연금 세액공제 한도 소진",
        detail: `연금 납입이 한도(${formatKrw(pensionLimit)})에 도달했습니다. 참고용 추정치다.`,
        remaining: new Decimal(0),
        actionHref: "/investment",
      });
    }
  }

  const isaLimit = toNonNegative(input.isaLimit);
  const isaContributed = toNonNegative(input.isaContributed);
  if (isaLimit.isZero()) {
    items.push({
      code: "NO_ISA_DATA",
      severity: "info",
      title: "ISA 납입 한도 정보 없음",
      detail:
        "ISA 한도 행이 없어 잔여를 계산할 수 없습니다. ISA 계좌 등록 후 한도를 확인하세요.",
      remaining: null,
      actionHref: "/investment",
    });
  } else {
    const remaining = isaLimit.minus(isaContributed);
    if (remaining.gt(0)) {
      items.push({
        code: "ISA_REMAINING",
        severity: "warning",
        title: "ISA 납입 잔여",
        detail: `연내 추가 납입 여력 ${formatKrw(remaining)} (한도 ${formatKrw(isaLimit)} · 기납입 ${formatKrw(isaContributed)}). 참고용 추정치다.`,
        remaining,
        actionHref: "/investment",
      });
    } else {
      items.push({
        code: "ISA_DONE",
        severity: "info",
        title: "ISA 한도 소진",
        detail: `ISA 납입이 한도(${formatKrw(isaLimit)})에 도달했습니다. 참고용 추정치다.`,
        remaining: new Decimal(0),
        actionHref: "/investment",
      });
    }
  }

  if (input.totalSalary == null || input.totalSalary <= 0) {
    items.push({
      code: "NO_SALARY",
      severity: "warning",
      title: "카드 시작선 확인 불가",
      detail: "총급여를 입력하면 25% 시작선 잔여를 계산합니다.",
      remaining: null,
      actionHref: "/ledger/tax-card",
    });
  } else if (input.cardPhase === "before_threshold") {
    const remaining = toNonNegative(input.cardRemainingToThreshold);
    items.push({
      code: "CARD_THRESHOLD",
      severity: "warning",
      title: "카드 25% 시작선 미도달",
      detail: `시작선까지 ${formatKrw(remaining)} 남았습니다. 도달 전에는 혜택 좋은 신용카드 사용이 유리합니다. 참고용 추정치다.`,
      remaining,
      actionHref: "/ledger/tax-card",
    });
  } else {
    const remaining = toNonNegative(input.cardRemainingDeductionLimit);
    items.push({
      code: "CARD_OK",
      severity: "info",
      title: "카드 25% 시작선 달성",
      detail: `시작선을 넘었습니다 (총 한도 잔여 ${formatKrw(remaining)}). 체크카드·현금영수증 활용을 검토하세요. 참고용 추정치다.`,
      remaining,
      actionHref: "/ledger/tax-card",
    });
  }

  return { year, month, visible: true, items };
}

export interface YearEndChecklistDbInput {
  year: number;
  /** 생략 시 현재 월. 10~12월이 아니면 빈 목록을 반환한다. */
  month?: number | null;
}

export type YearEndChecklistDbResult = YearEndChecklist & {
  pensionLimit: Decimal;
  pensionContributed: Decimal;
  isaLimit: Decimal;
  isaContributed: Decimal;
};

type DbClient = PrismaClient | Prisma.TransactionClient;

const PENSION_ACCOUNT_CODES = ["PENSION_SAVINGS", "IRP"] as const;
const ISA_ACCOUNT_CODES = ["ISA"] as const;

/**
 * DB에서 카드 집계 + 연금·ISA 연간 한도를 읽어 체크리스트를 만든다.
 * 연금·ISA는 활성 계좌의 해당 연도 한도·납입 합계 기준이며, 한도 행이
 * 없거나 한도 0원인 계좌는 잔여 계산에서 제외한다 (안내 항목으로 표시).
 */
export async function getYearEndChecklist(
  db: DbClient,
  input: YearEndChecklistDbInput,
): Promise<YearEndChecklistDbResult> {
  const month = input.month ?? new Date().getMonth() + 1;
  const tracker = await getTaxCardTracker(db, input.year);

  const yearlyLimits = await db.accountYearlyLimit.findMany({
    where: { year: input.year },
    include: { account: { include: { account_type: true } } },
  });

  let pensionLimit = new Decimal(0);
  let pensionContributed = new Decimal(0);
  let isaLimit = new Decimal(0);
  let isaContributed = new Decimal(0);

  for (const row of yearlyLimits) {
    if (!row.account?.is_active) {
      continue;
    }
    const code = row.account?.account_type?.code as string | undefined;
    const limit = toNonNegative(row.contribution_limit);
    if (limit.isZero()) {
      continue;
    }
    const contributed = toNonNegative(row.contributed_amount);
    if (
      code != null &&
      (PENSION_ACCOUNT_CODES as readonly string[]).includes(code)
    ) {
      pensionLimit = pensionLimit.plus(limit);
      pensionContributed = pensionContributed.plus(contributed);
    } else if (
      code != null &&
      (ISA_ACCOUNT_CODES as readonly string[]).includes(code)
    ) {
      isaLimit = isaLimit.plus(limit);
      isaContributed = isaContributed.plus(contributed);
    }
  }

  const checklist = computeYearEndChecklist({
    year: input.year,
    month,
    totalSalary: tracker.total_salary,
    cardThreshold: tracker.threshold,
    cardEligibleTotal: tracker.eligible_total,
    cardPhase: tracker.scenario.phase,
    cardRemainingToThreshold: tracker.scenario.remaining_to_threshold,
    cardRemainingDeductionLimit: tracker.scenario.remaining_deduction_limit,
    pensionLimit,
    pensionContributed,
    isaLimit,
    isaContributed,
  });

  return {
    ...checklist,
    pensionLimit,
    pensionContributed,
    isaLimit,
    isaContributed,
  };
}
