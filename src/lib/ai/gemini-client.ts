/**
 * Gemini API 무료 티어 클라이언트 래퍼 (Phase G2-4).
 *
 * - 공식 `@google/genai` SDK를 사용한다.
 * - 호출 직전 반드시 `assertSanitizedPayload`를 실행해 금지 6대 항목 전송을 차단한다.
 * - `Google Search Grounding` 등 과금 전환 가능성이 있는 도구는 사용하지 않는다.
 * - API 키 원문은 오류 메시지·로그 어디에도 노출하지 않는다.
 */
import { GoogleGenAI } from "@google/genai";

import {
  assertSanitizedPayload,
  type SanitizeGuardContext,
} from "@/lib/ai/sanitize";
import {
  AI_REPORT_DISCLAIMER,
  buildGeminiResponseJsonSchema,
  parseAssetAiReportJson,
  type AssetAiReport,
} from "@/lib/ai/schema";
import type { SanitizedAssetReportPayload } from "@/lib/ai/types";

/** G0-2 확정: 무료 티어 6단계 모델 폴백 체인 */
export const DEFAULT_GEMINI_MODELS = [
  "gemini-helium",
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
] as const;

export const DEFAULT_GEMINI_TIMEOUT_MS = 45_000;
export const DEFAULT_GEMINI_TEMPERATURE = 0.2;

export const ASSET_AI_SYSTEM_PROMPT =
  "너는 개인 자산 관리 앱의 비식별 집계 데이터를 해석하는 분석 도우미다. " +
  "입력된 JSON 수치만 근거로 사용해 한국어로 구조화된 리포트를 작성하라. " +
  "새로운 금액을 임의로 계산하거나, 존재하지 않는 거래·금융사를 추측하거나, " +
  "특정 금융상품 매매 권유·투자 자문을 하지 마라. " +
  `반드시 disclaimer 필드에 다음 문구를 포함하라: "${AI_REPORT_DISCLAIMER}"`;

export type GeminiErrorKind =
  | "missing_key"
  | "auth"
  | "rate_limit"
  | "not_found"
  | "transient"
  | "timeout"
  | "invalid_output";

export class GeminiClientError extends Error {
  readonly kind: GeminiErrorKind;
  readonly statusCode: number | null;
  readonly model: string | null;

  constructor(
    kind: GeminiErrorKind,
    message: string,
    options?: { statusCode?: number | null; model?: string | null },
  ) {
    super(message);
    this.name = "GeminiClientError";
    this.kind = kind;
    this.statusCode = options?.statusCode ?? null;
    this.model = options?.model ?? null;
  }
}

/** 환경변수 `GEMINI_MODELS`(쉼표 구분)에서 모델 폴백 체인을 읽는다. */
export function parseGeminiModelsFromEnv(
  raw: string | undefined = process.env.GEMINI_MODELS,
): string[] {
  if (!raw || !raw.trim()) {
    return [...DEFAULT_GEMINI_MODELS];
  }
  const models = raw
    .split(",")
    .map((m) => m.trim())
    .filter((m) => m.length > 0);
  return models.length > 0 ? models : [...DEFAULT_GEMINI_MODELS];
}

/** 오류 문자열에 API 키가 섞여 있더라도 마스킹해 유출을 방지한다. */
export function redactApiKey(text: string, apiKey?: string): string {
  let out = text.replace(/AIza[0-9A-Za-z\-_]{10,}/g, "[REDACTED_API_KEY]");
  if (apiKey && apiKey.length >= 6) {
    out = out.split(apiKey).join("[REDACTED_API_KEY]");
  }
  return out;
}

function extractHttpStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") {
    return null;
  }
  const record = error as Record<string, unknown>;
  for (const key of ["status", "statusCode", "code"]) {
    const val = record[key];
    if (typeof val === "number" && val >= 100 && val < 600) {
      return val;
    }
  }
  const msg = typeof record.message === "string" ? record.message : "";
  const match = /\b(400|401|403|404|429|500|502|503|504)\b/.exec(msg);
  return match ? Number(match[1]) : null;
}

export function classifyGeminiError(
  error: unknown,
  model: string,
  apiKey?: string,
): GeminiClientError {
  if (error instanceof GeminiClientError) {
    return error;
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return new GeminiClientError("timeout", "Gemini 요청 시간 초과", { model });
  }
  const status = extractHttpStatus(error);
  const rawMessage =
    error instanceof Error ? error.message : "Gemini API 호출 중 알 수 없는 오류가 발생했습니다.";
  const safeMessage = redactApiKey(rawMessage, apiKey);

  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(rawMessage)) {
    return new GeminiClientError("auth", `Gemini 인증 오류(${model}): ${safeMessage}`, {
      statusCode: status ?? 401,
      model,
    });
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(rawMessage)) {
    return new GeminiClientError("rate_limit", `Gemini 할당량 초과(${model}): ${safeMessage}`, {
      statusCode: 429,
      model,
    });
  }
  if (status === 404 || /NOT_FOUND|not found|not supported/i.test(rawMessage)) {
    return new GeminiClientError("not_found", `Gemini 모델 미지원(${model}): ${safeMessage}`, {
      statusCode: 404,
      model,
    });
  }
  return new GeminiClientError("transient", `Gemini 일시 오류(${model}): ${safeMessage}`, {
    statusCode: status,
    model,
  });
}

export function buildAssetAiUserPrompt(payload: SanitizedAssetReportPayload): string {
  const prevComparisonGuide = payload.prev_summary
    ? `직전 리포트(${payload.prev_summary.period_key}) 요약(prev_summary)과 비교해 개선/악화 포인트 및 이전 권장사항(action_items) 이행 여부를 cross_insights와 각 영역 해석에 반영해줘.\n`
    : "";
  return (
    `다음 ${payload.period.year}년 ${payload.period.month}월 기준(${payload.period.as_of_date}) ` +
    `비식별 자산 집계(${payload.report_type})를 분석해 지정된 JSON 스키마로 응답해줘.\n` +
    prevComparisonGuide +
    (payload.monthly_comparison ? "월간 비교 수치는 monthly_comparison의 각 시작일과 종료일을 기준으로 해석하고, cashflow의 월 전체 집계와 구분해줘. 연결 정산은 원거래에 귀속돼.\n" : "") +
    `집계 JSON:\n${JSON.stringify(payload)}`
  );
}

/** 테스트에서 SDK 호출을 주입할 수 있는 최소 인터페이스 */
export type GeminiGenerateFn = (params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  responseJsonSchema: Record<string, unknown>;
  temperature: number;
  timeoutMs: number;
}) => Promise<string>;

async function defaultGeminiGenerate(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  responseJsonSchema: Record<string, unknown>;
  temperature: number;
  timeoutMs: number;
}): Promise<string> {
  const ai = new GoogleGenAI({ apiKey: params.apiKey });
  const response = await ai.models.generateContent({
    model: params.model,
    contents: params.userPrompt,
    config: {
      systemInstruction: params.systemInstruction,
      temperature: params.temperature,
      responseMimeType: "application/json",
      responseJsonSchema: params.responseJsonSchema,
      abortSignal: AbortSignal.timeout(params.timeoutMs),
    },
  });
  return response.text ?? "";
}

export type CallGeminiReportOptions = {
  model: string;
  apiKey?: string;
  temperature?: number;
  timeoutMs?: number;
  guardContext?: SanitizeGuardContext;
  generateImpl?: GeminiGenerateFn;
};

/**
 * 단일 Gemini 모델로 Structured Outputs 자산 리포트를 생성한다.
 * - 호출 전 `assertSanitizedPayload`를 강제하며, 위반 시 `SanitizeViolationError`를 그대로 전파한다.
 */
export async function callGeminiStructuredReport(
  payload: SanitizedAssetReportPayload,
  options: CallGeminiReportOptions,
): Promise<AssetAiReport> {
  // 1. 외부 전송 직전 3중 비식별 가드 강제 (위반 시 폴백 없이 즉시 차단)
  assertSanitizedPayload(payload, options.guardContext);

  const apiKey = (options.apiKey ?? process.env.GEMINI_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new GeminiClientError("missing_key", "GEMINI_API_KEY 환경변수가 설정되지 않았습니다.", {
      model: options.model,
    });
  }

  const generateImpl = options.generateImpl ?? defaultGeminiGenerate;
  const temperature = Math.min(options.temperature ?? DEFAULT_GEMINI_TEMPERATURE, 0.2);
  const timeoutMs = options.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
  const responseJsonSchema = buildGeminiResponseJsonSchema();
  const userPrompt = buildAssetAiUserPrompt(payload);

  let rawText: string;
  try {
    rawText = await generateImpl({
      apiKey,
      model: options.model,
      systemInstruction: ASSET_AI_SYSTEM_PROMPT,
      userPrompt,
      responseJsonSchema,
      temperature,
      timeoutMs,
    });
  } catch (error) {
    throw classifyGeminiError(error, options.model, apiKey);
  }

  if (!rawText || !rawText.trim()) {
    throw new GeminiClientError("invalid_output", `Gemini 응답이 비어 있습니다(${options.model}).`, {
      model: options.model,
    });
  }

  try {
    return parseAssetAiReportJson(rawText);
  } catch (error) {
    const safeMsg = redactApiKey(
      error instanceof Error ? error.message : "스키마 검증 실패",
      apiKey,
    );
    throw new GeminiClientError(
      "invalid_output",
      `Gemini 응답 스키마 검증 실패(${options.model}): ${safeMsg}`,
      { model: options.model },
    );
  }
}
