/**
 * Gemini Structured Outputs용 Zod v4 스키마 및 JSON Schema 변환기 (Phase G2-2).
 *
 * - Zod v4 `z.toJSONSchema()`로 JSON Schema를 생성하되, Gemini `responseJsonSchema` /
 *   `responseSchema`에서 거부될 수 있는 메타 키워드(`$schema`, `additionalProperties`)를
 *   재귀적으로 제거해 호환성을 보장한다.
 */
import { z } from "zod";

export const AI_REPORT_DISCLAIMER =
  "본 내용은 입력된 비식별 집계 수치를 바탕으로 생성된 참고용 분석이며 투자 자문이나 매매 권유가 아닙니다.";

export const HealthSignalSchema = z.object({
  domain: z.enum(["cashflow", "portfolio", "tax", "debt"]),
  status: z.enum(["good", "watch", "action"]),
  summary: z.string().min(1).max(300),
});

export const ActionItemSchema = z.object({
  priority: z.number().int().min(1).max(5),
  category: z.enum(["cashflow", "portfolio", "tax", "card", "debt"]),
  title: z.string().min(1).max(120),
  rationale: z.string().min(1).max(400),
});

export const AssetAiReportSchema = z.object({
  headline: z.string().min(1).max(200),
  health_signals: z.array(HealthSignalSchema).min(1).max(6),
  cross_insights: z.array(z.string().min(1).max(350)).min(1).max(5),
  cashflow_review: z.string().min(1).max(1000),
  portfolio_review: z.string().min(1).max(1000),
  tax_strategy: z.string().min(1).max(1000),
  action_items: z.array(ActionItemSchema).min(1).max(5),
  disclaimer: z.string().min(1).max(300),
});

export type AssetAiReport = z.infer<typeof AssetAiReportSchema>;
export type HealthSignal = z.infer<typeof HealthSignalSchema>;
export type ActionItem = z.infer<typeof ActionItemSchema>;

const UNSUPPORTED_SCHEMA_KEYS = new Set(["$schema", "additionalProperties", "$defs", "definitions"]);

function stripUnsupportedJsonSchemaKeys(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => stripUnsupportedJsonSchemaKeys(item));
  }
  if (node && typeof node === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (UNSUPPORTED_SCHEMA_KEYS.has(key)) {
        continue;
      }
      out[key] = stripUnsupportedJsonSchemaKeys(value);
    }
    return out;
  }
  return node;
}

/**
 * Zod v4 스키마를 Gemini `responseJsonSchema`에 바로 전달 가능한 정제된 JSON Schema로 변환한다.
 */
export function buildGeminiResponseJsonSchema(
  schema: z.ZodType = AssetAiReportSchema,
): Record<string, unknown> {
  const raw = z.toJSONSchema(schema);
  return stripUnsupportedJsonSchemaKeys(raw) as Record<string, unknown>;
}

/**
 * 모델이 반환한 JSON 문자열(또는 코드펜스로 감싼 JSON)을 파싱하고 Zod 스키마로 검증한다.
 * 면책 문구가 누락되거나 비어 있으면 고정 면책 문구로 보정한다.
 */
export function parseAssetAiReportJson(rawText: string): AssetAiReport {
  const trimmed = rawText.trim();
  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(unwrapped);
  } catch {
    throw new Error("AI 응답이 유효한 JSON 형식이 아닙니다.");
  }

  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const record = parsed as Record<string, unknown>;
    if (typeof record.disclaimer !== "string" || !record.disclaimer.trim()) {
      record.disclaimer = AI_REPORT_DISCLAIMER;
    }
  }

  return AssetAiReportSchema.parse(parsed);
}
