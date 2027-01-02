/**
 * 목표 코치 AI 조언 API.
 *
 * - GET  /api/v1/savings-goal/coach/advice
 *   캐시 파일(`data/ai-cache/savings-coach-YYYY-MM.json`)만 조회해 반환한다 (외부 LLM 호출 0회).
 * - POST /api/v1/savings-goal/coach/advice
 *   비식별 목표 코치 페이로드 생성 → 3중 비식별 가드 → SHA-256 해시 캐시 확인 →
 *   미스(또는 force=true) 시 다단계 폴백(Gemini 6모델 → 로컬 Ollama → 결정적 템플릿) 실행 후 반환한다.
 */
import type { NextRequest } from "next/server";

import {
  buildSanitizedSavingsCoachPayload,
  generateSavingsCoachAdvice,
  readCachedSavingsCoachAdvice,
} from "@/lib/ai/savings-coach-advice";
import { SanitizeViolationError } from "@/lib/ai/sanitize";
import { handleRouteError, jsonOk, parseJsonBody } from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { ServiceError } from "@/lib/service-error";
import { getKstDateString } from "@/lib/utils/kst-date";
import { savingsCoachAdvicePostSchema } from "@/lib/validations/savings-goal";

function resolveCacheDir(): string | undefined {
  const override = process.env.AI_CACHE_DIR?.trim();
  return override || undefined;
}

export async function GET() {
  try {
    const periodKey = getKstDateString(new Date()).slice(0, 7);
    const cached = readCachedSavingsCoachAdvice({
      periodKey,
      cacheDir: resolveCacheDir(),
    });

    if (!cached) {
      return jsonOk(
        {
          cached: false,
          period_key: periodKey,
          source: null,
          model: null,
          attempted_models: [],
          input_hash: null,
          created_at: null,
          advice: null,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    return jsonOk(
      {
        cached: true,
        period_key: cached.period_key,
        source: cached.source,
        model: cached.model,
        attempted_models: cached.attempted_models,
        input_hash: cached.input_hash,
        created_at: cached.created_at,
        advice: cached.advice,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    let rawBody: unknown = {};
    try {
      const text = await request.text();
      rawBody = text.trim() ? JSON.parse(text) : {};
    } catch {
      throw new ServiceError(422, "요청 본문이 올바른 JSON 형식이 아닙니다.");
    }

    const parsed = parseJsonBody(savingsCoachAdvicePostSchema, rawBody);
    const cacheDir = resolveCacheDir();
    const built = await buildSanitizedSavingsCoachPayload(prisma);
    const result = await generateSavingsCoachAdvice(built.payload, {
      provider: parsed.provider,
      force: parsed.force,
      cacheDir,
      guardContext: built.guardContext,
    });

    return jsonOk(
      {
        cached: result.cached,
        period_key: result.period_key,
        source: result.source,
        model: result.model,
        attempted_models: result.attempted_models,
        input_hash: result.input_hash,
        created_at: result.created_at,
        advice: result.advice,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof SanitizeViolationError) {
      return handleRouteError(new ServiceError(422, error.message));
    }
    return handleRouteError(error);
  }
}
