/**
 * 통합 자산 AI 분석 CLI (Phase G3-2).
 *
 * 서버와 독립적으로 실행된다. 로컬 DB에서 비식별 집계 페이로드를 생성하고,
 * 다단계 폴백(Gemini 무료 6모델 → 로컬 Ollama → 결정적 템플릿) + SHA-256 해시 캐시를 거쳐
 * 마크다운 리포트를 `logs/`에만 기록한다 (Git 미추적).
 *
 * 사용법:
 *   npm run report:ai -- --type monthly
 *   npm run report:ai -- --type monthly --month 2027-01 --provider auto
 *   npm run report:ai -- --type portfolio --dry-run
 *   npm run report:ai -- --type weekly --force
 */
import "dotenv/config";

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import type { PrismaClient } from "../src/generated/prisma/client";
import { buildSanitizedAssetReport } from "../src/lib/ai/asset-report-builder";
import type { AiExecutionSource } from "../src/lib/ai/cache";
import type { GeminiGenerateFn } from "../src/lib/ai/gemini-client";
import { renderAssetAiReportMarkdown } from "../src/lib/ai/markdown-renderer";
import {
  generateAssetAiReport,
  type AiProviderMode,
} from "../src/lib/ai/provider";
import type { AiReportType } from "../src/lib/ai/types";
import { prisma } from "../src/lib/db";
import { getKstDateString } from "../src/lib/services/account-sheets-config";

const ALLOWED_TYPES = new Set<AiReportType>(["monthly", "weekly", "portfolio", "tax"]);
const ALLOWED_PROVIDERS = new Set<AiProviderMode>(["auto", "gemini", "ollama", "template"]);

export type ParsedCliArgs = {
  reportType: AiReportType;
  year: number;
  month: number;
  provider?: AiProviderMode;
  dryRun: boolean;
  force: boolean;
};

export function parseAiReportArgs(args: string[], now: Date = new Date()): ParsedCliArgs {
  const dryRun = args.includes("--dry-run");
  const force = args.includes("--force");

  let reportType: AiReportType = "monthly";
  const typeIdx = args.indexOf("--type");
  if (typeIdx >= 0 && args[typeIdx + 1]) {
    const rawType = args[typeIdx + 1] as AiReportType;
    if (!ALLOWED_TYPES.has(rawType)) {
      throw new Error(
        `지원하지 않는 --type 값입니다: ${rawType} (허용: monthly | weekly | portfolio | tax)`,
      );
    }
    reportType = rawType;
  }

  let provider: AiProviderMode | undefined;
  const providerIdx = args.indexOf("--provider");
  if (providerIdx >= 0 && args[providerIdx + 1]) {
    const rawProvider = args[providerIdx + 1] as AiProviderMode;
    if (!ALLOWED_PROVIDERS.has(rawProvider)) {
      throw new Error(
        `지원하지 않는 --provider 값입니다: ${rawProvider} (허용: auto | gemini | ollama | template)`,
      );
    }
    provider = rawProvider;
  }

  const todayKst = getKstDateString(now);
  let year = Number(todayKst.slice(0, 4));
  let month = Number(todayKst.slice(5, 7));

  const monthIdx = args.indexOf("--month");
  if (monthIdx >= 0 && args[monthIdx + 1]) {
    const match = /^(\d{4})-(\d{2})$/.exec(args[monthIdx + 1]);
    if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) {
      throw new Error("월 형식을 확인하세요. --month YYYY-MM (예: 2027-01)");
    }
    year = Number(match[1]);
    month = Number(match[2]);
  }

  return { reportType, year, month, provider, dryRun, force };
}

export type RunAiAssetReportOptions = {
  reportType: AiReportType;
  year: number;
  month: number;
  provider?: AiProviderMode;
  dryRun: boolean;
  force?: boolean;
  outDir?: string;
  cacheDir?: string;
  db?: PrismaClient;
  asOf?: Date;
  geminiApiKey?: string;
  geminiModels?: string[];
  geminiGenerateImpl?: GeminiGenerateFn;
  ollamaFetchImpl?: typeof fetch;
};

export type RunAiAssetReportResult = {
  dryRun: boolean;
  filePath: string | null;
  periodKey: string;
  estimatedTokens: number;
  source: AiExecutionSource | null;
  model: string | null;
  cached: boolean;
  inputHash: string | null;
  markdown: string | null;
  dryRunOutput: Record<string, unknown> | null;
};

export async function runAiAssetReport(
  options: RunAiAssetReportOptions,
): Promise<RunAiAssetReportResult> {
  const db = options.db ?? prisma;
  const built = await buildSanitizedAssetReport(db, {
    reportType: options.reportType,
    year: options.year,
    month: options.month,
    asOf: options.asOf,
    cacheDir: options.cacheDir,
  });

  if (options.dryRun) {
    const periodKey =
      options.reportType === "weekly"
        ? built.payload.period.as_of_date
        : `${options.year}-${String(options.month).padStart(2, "0")}`;
    return {
      dryRun: true,
      filePath: null,
      periodKey,
      estimatedTokens: built.estimated_tokens,
      source: null,
      model: null,
      cached: false,
      inputHash: null,
      markdown: null,
      dryRunOutput: {
        dry_run: true,
        sanitize_guard: "PASSED",
        estimated_tokens: built.estimated_tokens,
        guard_context_stats: built.guard_context_stats,
        payload: built.payload,
      },
    };
  }

  const generated = await generateAssetAiReport(built.payload, {
    provider: options.provider,
    force: options.force,
    cacheDir: options.cacheDir,
    geminiApiKey: options.geminiApiKey,
    geminiModels: options.geminiModels,
    geminiGenerateImpl: options.geminiGenerateImpl,
    ollamaFetchImpl: options.ollamaFetchImpl,
    now: options.asOf,
  });

  const markdown = renderAssetAiReportMarkdown({
    reportType: options.reportType,
    periodKey: generated.period_key,
    asOfDate: built.payload.period.as_of_date,
    source: generated.source,
    model: generated.model,
    cached: generated.cached,
    inputHash: generated.input_hash,
    createdAt: generated.created_at,
    attemptedModels: generated.attempted_models,
    overview: built.payload.overview,
    report: generated.report,
  });

  const dir = options.outDir ?? path.join(process.cwd(), "logs");
  mkdirSync(dir, { recursive: true });
  const filePath = path.join(
    dir,
    `ai-asset-report-${options.reportType}-${generated.period_key}.md`,
  );
  writeFileSync(filePath, markdown, "utf8");

  return {
    dryRun: false,
    filePath,
    periodKey: generated.period_key,
    estimatedTokens: built.estimated_tokens,
    source: generated.source,
    model: generated.model,
    cached: generated.cached,
    inputHash: generated.input_hash,
    markdown,
    dryRunOutput: null,
  };
}

async function main(): Promise<void> {
  const parsed = parseAiReportArgs(process.argv.slice(2));
  try {
    const result = await runAiAssetReport({
      reportType: parsed.reportType,
      year: parsed.year,
      month: parsed.month,
      provider: parsed.provider,
      dryRun: parsed.dryRun,
      force: parsed.force,
    });

    if (result.dryRun && result.dryRunOutput) {
      console.log(JSON.stringify(result.dryRunOutput, null, 2));
      return;
    }

    // 콘솔에는 민감 수치·API 키를 출력하지 않고 메타 요약만 기록한다.
    console.log(
      `REPORT_OK path=${result.filePath} type=${parsed.reportType} period=${result.periodKey} ` +
        `source=${result.source} model=${result.model} cached=${result.cached} ` +
        `hash=${result.inputHash?.slice(0, 12) ?? "none"} tokens=${result.estimatedTokens}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(
      `[AI_REPORT_ERROR] ${error instanceof Error ? error.message : "AI 자산 리포트 생성에 실패했습니다."}`,
    );
    process.exit(1);
  });
}
