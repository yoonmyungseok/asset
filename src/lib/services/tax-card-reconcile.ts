import Decimal from "decimal.js";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";

import {
  TAX_CARD_2027_DRAFT,
  type TaxDeductionCode,
} from "@/lib/data/tax-card-rules-2027";
import {
  parseHometaxFile,
  type ParsedHometaxResult,
} from "@/lib/services/hometax-excel-parser";
import {
  getTaxCardTracker,
  type TaxCardTrackerResult,
} from "@/lib/services/tax-card-tracker";

type DbClient = PrismaClient | Prisma.TransactionClient;

/** M2-5 대사 허용 오차 기준: ±1% */
export const RECONCILE_TOLERANCE_RATE = new Decimal("0.01");

export type ReconcileStatus = "matched" | "within_tolerance" | "mismatch";

export interface TaxReconcileRow {
  code: TaxDeductionCode;
  label: string;
  app_amount: Decimal;
  hometax_amount: Decimal;
  diff_amount: Decimal;
  /** (app_amount - hometax_amount) / hometax_amount. 홈택스 0원 & 앱 > 0원이면 null */
  diff_rate: Decimal | null;
  within_tolerance: boolean;
  status: ReconcileStatus;
}

export interface TaxReconcileTotal {
  app_total: Decimal;
  hometax_total: Decimal;
  diff_amount: Decimal;
  diff_rate: Decimal | null;
  within_tolerance: boolean;
  status: ReconcileStatus;
}

export interface TaxReconcileCause {
  code: TaxDeductionCode | "TOTAL" | "UNMAPPED";
  severity: "info" | "warning";
  title: string;
  detail: string;
}

export interface TaxReconcileResult {
  year: number;
  file_name: string;
  file_format: ParsedHometaxResult["format"];
  parsed_row_count: number;
  skipped_row_count: number;
  tolerance_percent: number;
  overall_within_tolerance: boolean;
  total: TaxReconcileTotal;
  by_code: TaxReconcileRow[];
  app_unmapped_count: number;
  app_unmapped_total: Decimal;
  discrepancy_causes: TaxReconcileCause[];
  warnings: string[];
}

const ORDERED_CODES: readonly TaxDeductionCode[] = [
  "CREDIT",
  "DEBIT_CASH",
  "BOOK_PERF",
  "MARKET",
] as const;

function formatKrw(value: Decimal): string {
  const abs = value.abs().floor();
  const formatted = `${Number(abs.toFixed(0)).toLocaleString("ko-KR")}원`;
  return value.isNegative() ? `-${formatted}` : formatted;
}

function evaluateDiff(
  appAmount: Decimal,
  hometaxAmount: Decimal,
): {
  diff_amount: Decimal;
  diff_rate: Decimal | null;
  within_tolerance: boolean;
  status: ReconcileStatus;
} {
  const diffAmount = appAmount.minus(hometaxAmount);

  if (diffAmount.isZero()) {
    return {
      diff_amount: new Decimal(0),
      diff_rate: new Decimal(0),
      within_tolerance: true,
      status: "matched",
    };
  }

  if (hometaxAmount.isZero()) {
    return {
      diff_amount: diffAmount,
      diff_rate: null,
      within_tolerance: false,
      status: "mismatch",
    };
  }

  const diffRate = diffAmount.div(hometaxAmount.abs());
  const within = diffRate.abs().lte(RECONCILE_TOLERANCE_RATE);
  return {
    diff_amount: diffAmount,
    diff_rate: diffRate,
    within_tolerance: within,
    status: within ? "within_tolerance" : "mismatch",
  };
}

/**
 * 유형별 차이 패턴을 분석해 점검해야 할 차이 원인 후보를 목록화한다.
 */
function buildDiscrepancyCauses(
  rows: readonly TaxReconcileRow[],
  total: TaxReconcileTotal,
  tracker: Pick<TaxCardTrackerResult, "unmapped_count" | "unmapped_total">,
): TaxReconcileCause[] {
  const causes: TaxReconcileCause[] = [];
  const rowByCode = new Map(rows.map((row) => [row.code, row]));

  if (tracker.unmapped_count > 0) {
    causes.push({
      code: "UNMAPPED",
      severity: "warning",
      title: `앱 미분류 지출 ${tracker.unmapped_count}건(${formatKrw(tracker.unmapped_total)}) 존재`,
      detail:
        "카테고리 매핑이 없거나 #현금영수증 태그가 꺼진 현금·계좌이체·선불(네이버페이·상품권·지역화폐) 거래가 집계에서 빠져 있습니다. 홈택스보다 앱 금액이 적게 나올 수 있습니다.",
    });
  }

  const marketRow = rowByCode.get("MARKET");
  if (marketRow && !marketRow.within_tolerance && marketRow.diff_amount.isNegative()) {
    causes.push({
      code: "MARKET",
      severity: "warning",
      title: `전통시장 집계 부족 (${formatKrw(marketRow.diff_amount)})`,
      detail:
        "가계부에서 재래시장 결제 거래에 #전통시장 태그가 누락되면 신용·체크카드 일반 항목으로 분류됩니다.",
    });
  }

  const bookRow = rowByCode.get("BOOK_PERF");
  if (bookRow && !bookRow.within_tolerance && bookRow.diff_amount.isNegative()) {
    causes.push({
      code: "BOOK_PERF",
      severity: "warning",
      title: `도서·공연·문화 집계 부족 (${formatKrw(bookRow.diff_amount)})`,
      detail:
        "가계부에서 도서·공연·박물관·미술관·체육시설 거래에 #도서공연 태그가 누락되면 일반 카드 사용액으로 분류됩니다.",
    });
  }

  const debitRow = rowByCode.get("DEBIT_CASH");
  if (debitRow && !debitRow.within_tolerance) {
    if (debitRow.diff_amount.isNegative()) {
      causes.push({
        code: "DEBIT_CASH",
        severity: "warning",
        title: `체크카드·현금영수증 앱 집계 부족 (${formatKrw(debitRow.diff_amount)})`,
        detail:
          "현금·계좌이체·선불(네이버페이·상품권·지역화폐) 결제 중 현금영수증을 발급받았으나 #현금영수증 태그를 켜지 않은 거래, 또는 기명식 선불카드·지역화폐 사용분이 누락되었을 수 있습니다.",
      });
    } else if (debitRow.diff_amount.isPositive()) {
      causes.push({
        code: "DEBIT_CASH",
        severity: "warning",
        title: `체크카드·현금영수증 앱 집계 초과 (+${formatKrw(debitRow.diff_amount)})`,
        detail:
          "공제 제외 항목(세금·보험·상품권·해외결제·통신비 기기할부 등)이 포함되었거나 취소·환불 거래가 가계부에 반영되지 않았을 수 있습니다.",
      });
    }
  }

  const creditRow = rowByCode.get("CREDIT");
  if (creditRow && !creditRow.within_tolerance) {
    if (creditRow.diff_amount.isPositive()) {
      // 전통시장/도서공연 태그 누락으로 인해 신용카드 쪽이 초과한 패턴인지 확인한다.
      const taggedShortfall = Decimal.max(
        0,
        (marketRow?.diff_amount.isNegative() ? marketRow.diff_amount.abs() : new Decimal(0)).plus(
          bookRow?.diff_amount.isNegative() ? bookRow.diff_amount.abs() : new Decimal(0),
        ),
      );
      if (taggedShortfall.gt(0)) {
        causes.push({
          code: "CREDIT",
          severity: "info",
          title: `신용카드 초과분 일부(+${formatKrw(creditRow.diff_amount)})가 태그 누락분과 상쇄 가능`,
          detail:
            "전통시장·도서공연 거래에 태그가 없으면 신용카드 일반 항목에 합산됩니다. 해당 거래에 태그를 달면 두 유형의 차이가 함께 줄어듭니다.",
        });
      } else {
        causes.push({
          code: "CREDIT",
          severity: "warning",
          title: `신용카드 앱 집계 초과 (+${formatKrw(creditRow.diff_amount)})`,
          detail:
            "공제 제외 대상(보험료·세금·공과금·해외결제·자동차 구입·통신비 기기할부·상품권)이 앱에 포함되었거나, 카드 취소·부분환불이 누락되었을 수 있습니다.",
        });
      }
    } else if (creditRow.diff_amount.isNegative()) {
      causes.push({
        code: "CREDIT",
        severity: "warning",
        title: `신용카드 앱 집계 부족 (${formatKrw(creditRow.diff_amount)})`,
        detail:
          "가계부에 미입력된 카드 결제, 할부 결제 시점 차이(홈택스는 결제일 기준 전액 집계), 또는 부양가족 카드 사용분 포함 여부를 확인하세요.",
      });
    }
  }

  if (!total.within_tolerance && causes.length === 0) {
    causes.push({
      code: "TOTAL",
      severity: "warning",
      title: `총액 차이 ${formatKrw(total.diff_amount)} 확인 필요`,
      detail:
        "결제일과 승인일 차이(연말 12월 말 결제분), 환불 거래 반영 여부, 공제 제외 카테고리 누락 여부를 점검하세요.",
    });
  }

  return causes;
}

/**
 * 앱 집계 결과와 파싱된 홈택스 자료를 유형별로 대사한다(순수 함수).
 */
export function compareTaxCardWithHometax(
  tracker: Pick<
    TaxCardTrackerResult,
    "year" | "by_code" | "eligible_total" | "unmapped_count" | "unmapped_total"
  >,
  parsed: ParsedHometaxResult,
): TaxReconcileResult {
  const appByCode = new Map(
    tracker.by_code.map((row) => [row.code, row]),
  );
  const labelByCode = new Map<string, string>(
    TAX_CARD_2027_DRAFT.rates.map((rate) => [rate.code, rate.label]),
  );

  const rows: TaxReconcileRow[] = ORDERED_CODES.map((code) => {
    const appRow = appByCode.get(code);
    const appAmount = appRow?.amount ?? new Decimal(0);
    const hometaxAmount = parsed.totalsByCode[code] ?? new Decimal(0);
    const evaluated = evaluateDiff(appAmount, hometaxAmount);
    return {
      code,
      label: appRow?.label ?? labelByCode.get(code) ?? code,
      app_amount: appAmount,
      hometax_amount: hometaxAmount,
      ...evaluated,
    };
  });

  const totalEvaluated = evaluateDiff(tracker.eligible_total, parsed.totalAmount);
  const total: TaxReconcileTotal = {
    app_total: tracker.eligible_total,
    hometax_total: parsed.totalAmount,
    ...totalEvaluated,
  };

  const overallWithinTolerance =
    total.within_tolerance && rows.every((row) => row.within_tolerance);

  const discrepancyCauses = buildDiscrepancyCauses(rows, total, tracker);

  return {
    year: tracker.year,
    file_name: parsed.fileName,
    file_format: parsed.format,
    parsed_row_count: parsed.parsedRowCount,
    skipped_row_count: parsed.skippedRowCount,
    tolerance_percent: RECONCILE_TOLERANCE_RATE.mul(100).toNumber(),
    overall_within_tolerance: overallWithinTolerance,
    total,
    by_code: rows,
    app_unmapped_count: tracker.unmapped_count,
    app_unmapped_total: tracker.unmapped_total,
    discrepancy_causes: discrepancyCauses,
    warnings: parsed.warnings,
  };
}

/**
 * DB에서 해당 귀속연도 앱 집계를 조회하고 업로드된 홈택스 파일과 대사한다.
 */
export async function reconcileTaxCardWithHometax(
  db: DbClient,
  year: number,
  file: { name: string; buffer: Buffer },
): Promise<TaxReconcileResult> {
  const [tracker, parsed] = await Promise.all([
    getTaxCardTracker(db, year),
    Promise.resolve().then(() => parseHometaxFile(file.buffer, file.name)),
  ]);
  return compareTaxCardWithHometax(tracker, parsed);
}
