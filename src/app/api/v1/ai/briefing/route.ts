/**
 * AI 자산 브리핑 API (Phase G4-2).
 *
 * - GET  /api/v1/ai/briefing?type=monthly&year=&month=
 *   캐시 파일(`data/ai-cache/`)만 조회해 반환한다 (외부 LLM API 호출 0회).
 * - POST /api/v1/ai/briefing
 *   비식별 통합 페이로드 생성 → SHA-256 해시 캐시 확인 → 미스(또는 force=true) 시
 *   다단계 폴백(Gemini 6모델 → Ollama → 템플릿) 실행 후 반환한다.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { buildSanitizedAssetReport } from "@/lib/ai/asset-report-builder";
import { readCachedAiReport } from "@/lib/ai/cache";
import { generateAssetAiReport } from "@/lib/ai/provider";
import { SanitizeViolationError } from "@/lib/ai/sanitize";
import type { AiReportType } from "@/lib/ai/types";
import { handleRouteError, jsonOk, parseJsonBody } from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { ServiceError } from "@/lib/service-error";
import { getKstDateString } from "@/lib/services/account-sheets-config";

const reportTypeSchema = z.enum(["monthly", "weekly", "portfolio", "tax"]);

const briefingPostSchema = z.object({
  type: reportTypeSchema.default("monthly"),
  year: z.number().int().min(2000).max(2100).optional(),
  month: z.number().int().min(1).max(12).optional(),
  provider: z.enum(["auto", "gemini", "ollama", "template"]).optional(),
  force: z.boolean().default(false),
});

function resolveCacheDir(): string | undefined {
  const override = process.env.AI_CACHE_DIR?.trim();
  return override || undefined;
}

function resolvePeriodKey(type: AiReportType, year: number, month: number, todayKst: string): string {
  if (type === "weekly") {
    return todayKst;
  }
  return `${year}-${String(month).padStart(2, "0")}`;
}

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const rawType = searchParams.get("type") ?? "monthly";
    const parsedType = reportTypeSchema.safeParse(rawType);
    if (!parsedType.success) {
      throw new ServiceError(422, "지원하지 않는 리포트 유형입니다 (monthly|weekly|portfolio|tax).");
    }

    const todayKst = getKstDateString(new Date());
    const defaultYear = Number(todayKst.slice(0, 4));
    const defaultMonth = Number(todayKst.slice(5, 7));

    const yearRaw = searchParams.get("year");
    const monthRaw = searchParams.get("month");
    const year = yearRaw ? Number(yearRaw) : defaultYear;
    const month = monthRaw ? Number(monthRaw) : defaultMonth;

    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new ServiceError(422, "올바른 연도(year)를 입력하세요.");
    }
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw new ServiceError(422, "올바른 월(month)을 입력하세요.");
    }

    const periodKey = resolvePeriodKey(parsedType.data, year, month, todayKst);
    const cached = readCachedAiReport({
      reportType: parsedType.data,
      periodKey,
      cacheDir: resolveCacheDir(),
    });

    if (!cached) {
      return jsonOk({
        cached: false,
        report_type: parsedType.data,
        period_key: periodKey,
        source: null,
        model: null,
        attempted_models: [],
        input_hash: null,
        created_at: null,
        report: null,
      });
    }

    return jsonOk({
      cached: true,
      report_type: cached.report_type,
      period_key: cached.period_key,
      source: cached.source,
      model: cached.model,
      attempted_models: cached.attempted_models,
      input_hash: cached.input_hash,
      created_at: cached.created_at,
      monthly_comparison: cached.monthly_comparison ?? null,
      report: cached.report,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

async function generate(request: NextRequest, onProgress?: (stage: string, attempt?: { current: number; total: number }) => void) {
  try {
    let rawBody: unknown = {};
    try {
      const text = await request.text();
      rawBody = text.trim() ? JSON.parse(text) : {};
    } catch {
      throw new ServiceError(422, "요청 본문이 올바른 JSON 형식이 아닙니다.");
    }

    const payload = parseJsonBody(briefingPostSchema, rawBody);
    const cacheDir = resolveCacheDir();
    onProgress?.("building");
    const built = await buildSanitizedAssetReport(prisma, {
      reportType: payload.type,
      year: payload.year,
      month: payload.month,
      cacheDir,
    });

    const result = await generateAssetAiReport(built.payload, {
      provider: payload.provider,
      onProgress,
      force: payload.force,
      cacheDir,
    });

    return jsonOk({
      cached: result.cached,
      report_type: payload.type,
      period_key: result.period_key,
      source: result.source,
      model: result.model,
      attempted_models: result.attempted_models,
      input_hash: result.input_hash,
      created_at: result.created_at,
      monthly_comparison: result.monthly_comparison ?? null,
      report: result.report,
    });
  } catch (error) {
    if (error instanceof SanitizeViolationError) {
      return handleRouteError(new ServiceError(422, error.message));
    }
    return handleRouteError(error);
  }
}

/** 진행 상태를 요청한 클라이언트에만 NDJSON으로 전달한다. */
export async function POST(request: NextRequest) {
  if (request.headers.get("accept") !== "application/x-ndjson") return generate(request);
  const encoder = new TextEncoder();
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: object) => {
        if (!closed) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      void (async () => {
        try {
          const response = await generate(request, (stage, attempt) => send({ stage, ...(attempt ? { attempt } : {}) }));
          const data = await response.json();
          send(response.ok ? { result: data } : { error: "브리핑 생성에 실패했습니다." });
        } catch {
          console.warn("[ai-briefing] stage=request failure=unknown");
          send({ error: "브리핑 생성에 실패했습니다." });
        } finally {
          if (!closed) controller.close();
        }
      })();
    },
    cancel() { closed = true; },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store, no-transform" } });
}
