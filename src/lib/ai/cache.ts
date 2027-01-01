/**
 * 입력 JSON SHA-256 해시 기반 파일 캐시 (Phase G2-3).
 *
 * - 기본 경로: `data/ai-cache/<reportType>-<periodKey>.json` (Git 미추적)
 * - 동일 `(report_type, period_key, input_hash)` 요청 시 API 호출 없이 캐시를 재사용한다.
 * - 캐시 파일이 손상되었거나 스키마가 맞지 않으면 예외를 던지지 않고 캐시 미스로 처리한다.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { AssetAiReportSchema, type AssetAiReport } from "@/lib/ai/schema";
import type { AiReportType } from "@/lib/ai/types";
import { z } from "zod";

const monthlyComparisonSchema = z.object({
  current_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  current_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  previous_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  previous_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  current_income: z.string().regex(/^-?\d+$/),
  previous_income: z.string().regex(/^-?\d+$/),
  current_expense: z.string().regex(/^-?\d+$/),
  previous_expense: z.string().regex(/^-?\d+$/),
});

export type AiExecutionSource = "gemini" | "ollama" | "template";

export type CachedAiReportEntry = {
  schema_version: "1.0";
  report_type: AiReportType;
  period_key: string;
  input_hash: string;
  source: AiExecutionSource;
  model: string;
  attempted_models: string[];
  created_at: string;
  report: AssetAiReport;
  monthly_comparison?: z.infer<typeof monthlyComparisonSchema> | null;
};

/**
 * 키 순서 차이에 흔들리지 않는 결정적(canonical) JSON 문자열로 SHA-256 해시를 계산한다.
 */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item));
  }
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function computePayloadHash(payload: unknown): string {
  const canonical = JSON.stringify(canonicalize(payload));
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function getDefaultAiCacheDir(): string {
  return path.join(/* turbopackIgnore: true */ process.cwd(), "data", "ai-cache");
}

function sanitizeFileSegment(segment: string): string {
  return segment.replace(/[^a-zA-Z0-9_-]/g, "_");
}

export function resolveAiCacheFilePath(
  reportType: AiReportType,
  periodKey: string,
  cacheDir: string = getDefaultAiCacheDir(),
): string {
  const safeType = sanitizeFileSegment(reportType);
  const safePeriod = sanitizeFileSegment(periodKey);
  return path.join(cacheDir, `${safeType}-${safePeriod}.json`);
}

/**
 * 캐시 파일을 읽어 구조가 유효하면 반환한다.
 * `expectedInputHash`가 주어졌을 때 해시가 다르면 null(캐시 미스)을 반환한다.
 */
export function readCachedAiReport(options: {
  reportType: AiReportType;
  periodKey: string;
  expectedInputHash?: string;
  cacheDir?: string;
}): CachedAiReportEntry | null {
  const filePath = resolveAiCacheFilePath(
    options.reportType,
    options.periodKey,
    options.cacheDir,
  );
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<CachedAiReportEntry>;
    if (
      parsed.schema_version !== "1.0" ||
      parsed.report_type !== options.reportType ||
      parsed.period_key !== options.periodKey ||
      typeof parsed.input_hash !== "string" ||
      typeof parsed.model !== "string" ||
      typeof parsed.created_at !== "string" ||
      !Array.isArray(parsed.attempted_models) ||
      (parsed.source !== "gemini" && parsed.source !== "ollama" && parsed.source !== "template")
    ) {
      return null;
    }
    if (options.expectedInputHash && parsed.input_hash !== options.expectedInputHash) {
      return null;
    }
    const report = AssetAiReportSchema.parse(parsed.report);
    return {
      schema_version: "1.0",
      report_type: parsed.report_type,
      period_key: parsed.period_key,
      input_hash: parsed.input_hash,
      source: parsed.source,
      model: parsed.model,
      attempted_models: parsed.attempted_models.filter((m): m is string => typeof m === "string"),
      created_at: parsed.created_at,
      report,
      monthly_comparison: monthlyComparisonSchema.safeParse(parsed.monthly_comparison).data ?? null,
    };
  } catch {
    return null;
  }
}

export function writeCachedAiReport(
  entry: CachedAiReportEntry,
  cacheDir: string = getDefaultAiCacheDir(),
): string {
  mkdirSync(cacheDir, { recursive: true });
  const filePath = resolveAiCacheFilePath(entry.report_type, entry.period_key, cacheDir);
  writeFileSync(filePath, JSON.stringify(entry, null, 2), "utf8");
  return filePath;
}

/**
 * 직전 기간(월간·포트폴리오·절세는 직전 월 YYYY-MM, 주간은 기준일 이전 최신 weekly-YYYY-MM-DD)의
 * 캐시 리포트를 안전하게 조회한다. 없거나 손상된 경우 null을 반환한다.
 */
export function readPreviousCachedAiReport(options: {
  reportType: AiReportType;
  year: number;
  month: number;
  asOfDate: string;
  cacheDir?: string;
}): CachedAiReportEntry | null {
  const cacheDir = options.cacheDir ?? getDefaultAiCacheDir();

  if (options.reportType !== "weekly") {
    const prevYear = options.month === 1 ? options.year - 1 : options.year;
    const prevMonth = options.month === 1 ? 12 : options.month - 1;
    const prevPeriodKey = `${prevYear}-${String(prevMonth).padStart(2, "0")}`;
    return readCachedAiReport({
      reportType: options.reportType,
      periodKey: prevPeriodKey,
      cacheDir,
    });
  }

  let files: string[];
  try {
    files = readdirSync(cacheDir);
  } catch {
    return null;
  }

  const candidateDates: string[] = [];
  for (const name of files) {
    const match = /^weekly-(\d{4}-\d{2}-\d{2})\.json$/.exec(name);
    if (match && match[1] < options.asOfDate) {
      candidateDates.push(match[1]);
    }
  }
  candidateDates.sort((a, b) => b.localeCompare(a));

  for (const dateKey of candidateDates) {
    const entry = readCachedAiReport({
      reportType: "weekly",
      periodKey: dateKey,
      cacheDir,
    });
    if (entry) {
      return entry;
    }
  }

  return null;
}
