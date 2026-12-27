/**
 * 월간 연금·ISA 정기 리포트 생성 (M4-5).
 * 서버와 독립적으로 실행된다. launchd 월간 호출을 전제로 하며, 직접 DB를 읽는다.
 * 매매 주문·외부 전송을 하지 않고, 리포트 마크다운을 `logs/`에만 쓴다 (git 미추적).
 *
 * 사용법: tsx scripts/monthly-pension-report.ts [--month YYYY-MM] [--dry-run]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { prisma } from "../src/lib/db";
import { getKstDateString } from "../src/lib/services/account-sheets-config";
import {
  getDriftReport,
  RISK_BASIS_NOTE,
  type DriftReport,
} from "../src/lib/services/drift-report";
import {
  getTargetAllocationSummary,
  type TargetAllocationSummary,
} from "../src/lib/services/target-allocations";

export const REPORT_DISCLAIMER =
  "본 내용은 정보 제공 목적이며 투자 자문이나 매매 권유가 아닙니다.";

export type MonthlyReportInput = {
  year: number;
  month: number;
  generatedAt: string;
  targets: TargetAllocationSummary | null;
  drift: DriftReport | null;
};

function section(title: string, body: string): string {
  return `## ${title}\n\n${body}\n`;
}

/** 리포트 본문을 만든다 (순수 함수 — 파일·DB 접근 없음). */
export function buildMonthlyPensionReport(input: MonthlyReportInput): string {
  const { year, month, generatedAt, targets, drift } = input;
  const ym = `${year}-${String(month).padStart(2, "0")}`;
  const lines: string[] = [
    `# 연금·ISA 월간 정기 리포트 (${ym})`,
    ``,
    `- 생성 시각: ${generatedAt}`,
    `- 데이터 출처: 앱 DB 직접 조회 (서버 독립 실행)`,
    ``,
  ];

  if (!targets || targets.items.length === 0) {
    lines.push(section("목표 비중", "설정된 목표 비중이 없습니다 (NO_TARGETS)."));
  } else {
    const rows = targets.items.map(
      (item) =>
        `- ${item.account_name}: 목표 ${item.target_weight_percent.toString()}% (허용 밴드 ±${item.tolerance_band_percent.toString()}%p)`,
    );
    rows.push(
      ``,
      `- 합계: ${targets.total_weight_percent.toString()}% (${targets.is_balanced ? "100% 균형" : `불균형 ${targets.unbalanced_by.toString()}%p`})`,
    );
    lines.push(section("목표 비중", rows.join("\n")));
  }

  if (!drift || drift.items.length === 0) {
    lines.push(
      section(
        "드리프트·규제·잔여",
        "목표가 설정된 계좌가 없어 계산하지 않았습니다 (NO_DATA).",
      ),
    );
  } else {
    const rows = drift.items.map((item) => {
      const weight = item.current_weight_percent?.toString() ?? "산출 불가";
      const diff = item.drift_pp?.toString() ?? "산출 불가";
      const band =
        item.is_out_of_band === null
          ? "산출 불가"
          : item.is_out_of_band
            ? "이탈"
            : "밴드 내";
      const risk =
        item.risk_breach_70 === null
          ? "해당 없음"
          : item.risk_breach_70
            ? "70% 초과"
            : "준수";
      const remaining = item.limit_remaining?.toString() ?? "해당 없음";
      const maturity = item.isa_maturity_date ?? "미입력";
      return (
        `- ${item.account_name}: 현재 비중 ${weight}% / 목표 대비 ${diff}%p (${band}), ` +
        `위험자산 비중 ${item.risky_ratio_percent?.toString() ?? "산출 불가"}% (${risk}), ` +
        `연간 납입 잔여 ${remaining}원, ISA 만기 ${maturity}`
      );
    });
    rows.push(
      ``,
      `- 평가액 합계: ${drift.total_value.toString()}원, 밴드 이탈 ${drift.out_of_band_count}건, 70% 초과 ${drift.risk_breach_count}건`,
      `- 위험자산 분류 기준: ${RISK_BASIS_NOTE}`,
    );
    lines.push(section("드리프트·규제·잔여", rows.join("\n")));
  }

  lines.push(section("면책 고지", REPORT_DISCLAIMER));
  return lines.join("\n");
}

function parseArgs(args: string[]): { year: number; month: number; dryRun: boolean } {
  const dryRun = args.includes("--dry-run");
  const monthIdx = args.indexOf("--month");
  if (monthIdx >= 0 && args[monthIdx + 1]) {
    const match = /^(\d{4})-(\d{2})$/.exec(args[monthIdx + 1]);
    if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) {
      throw new Error("월 형식을 확인하세요. --month YYYY-MM (예: 2027-01)");
    }
    return { year: Number(match[1]), month: Number(match[2]), dryRun };
  }
  const todayKst = getKstDateString(new Date());
  return {
    year: Number(todayKst.slice(0, 4)),
    month: Number(todayKst.slice(5, 7)),
    dryRun,
  };
}

export type ReportRunResult = {
  filePath: string | null;
  body: string;
  summary: string;
};

export async function runMonthlyReport(options: {
  year: number;
  month: number;
  dryRun: boolean;
  outDir?: string;
}): Promise<ReportRunResult> {
  const { year, month, dryRun } = options;
  const ym = `${year}-${String(month).padStart(2, "0")}`;
  const [targets, drift] = await Promise.all([
    getTargetAllocationSummary(prisma),
    getDriftReport(prisma, year),
  ]);
  const generatedAt = getKstDateString(new Date());
  const body = buildMonthlyPensionReport({
    year,
    month,
    generatedAt,
    targets,
    drift,
  });
  const summary =
    `accounts=${drift?.account_count ?? 0} ` +
    `balanced=${targets?.is_balanced ?? false} ` +
    `out_of_band=${drift?.out_of_band_count ?? 0} ` +
    `breaches=${drift?.risk_breach_count ?? 0}`;
  if (dryRun) {
    return { filePath: null, body, summary };
  }
  const dir = options.outDir ?? path.join(process.cwd(), "logs");
  mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `pension-report-${ym}.md`);
  writeFileSync(filePath, body, "utf8");
  return { filePath, body, summary };
}

async function main(): Promise<void> {
  const { year, month, dryRun } = parseArgs(process.argv.slice(2));
  try {
    const result = await runMonthlyReport({ year, month, dryRun });
    if (dryRun) {
      console.log(result.body);
    } else {
      console.log(`REPORT_OK path=${result.filePath} ${result.summary}`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`[REPORT_ERROR] ${error instanceof Error ? error.message : "리포트 생성에 실패했습니다."}`);
    process.exit(1);
  });
}
