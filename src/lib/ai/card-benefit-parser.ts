/**
 * 공개 카드 상품 안내 텍스트 → `card_benefits` 등록용 초안 JSON 파서 (Phase G5-1).
 *
 * - 입력 텍스트에 대해 외부 전송 전 반드시 `assertSanitizedPayload`(금지 6대 항목 Fail-Closed)를 실행한다.
 * - 다단계 폴백: Gemini 무료 6모델 체인(Structured Outputs) → 로컬 Ollama(루프백 강제) → 결정적 규칙 파서.
 * - DB에 직접 쓰지 않으며, 사용자가 검수 후 등록할 수 있는 `CardBenefitDraft[]` 초안만 반환한다.
 */
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

import {
  classifyGeminiError,
  DEFAULT_GEMINI_TEMPERATURE,
  DEFAULT_GEMINI_TIMEOUT_MS,
  GeminiClientError,
  parseGeminiModelsFromEnv,
  redactApiKey,
  type GeminiGenerateFn,
} from "@/lib/ai/gemini-client";
import type { AiExecutionSource } from "@/lib/ai/cache";
import { resolveAiProviderMode, type AiProviderMode } from "@/lib/ai/provider";
import {
  assertSanitizedPayload,
  SanitizeViolationError,
  type SanitizeGuardContext,
} from "@/lib/ai/sanitize";
import { buildGeminiResponseJsonSchema } from "@/lib/ai/schema";
import {
  assertLoopbackUrl,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  OLLAMA_KEEP_ALIVE,
  OLLAMA_TIMEOUT_MS,
} from "@/lib/services/ledger-narration";
import { cardBenefitTypeSchema } from "@/lib/validations/card";

export const CARD_BENEFIT_DRAFT_NOTICE =
  "자동 추출된 카드 혜택 초안입니다. 카드사 공식 약관·월 한도·전월 실적 조건을 직접 검수한 뒤 등록하세요.";

export const MAX_CARD_BENEFIT_INPUT_CHARS = 20_000;

/**
 * `cardBenefitCreateSchema`(`src/lib/validations/card.ts`)와 1:1 호환되는 초안 스키마.
 */
export const CardBenefitDraftSchema = z.object({
  category: z.string().trim().min(1).max(40),
  title: z.string().trim().min(1).max(100),
  benefit_type: cardBenefitTypeSchema.default("discount"),
  rate_or_amount: z.string().trim().min(1).max(60),
  monthly_limit: z.string().trim().max(60).nullable(),
  min_spending: z.number().int().min(0).nullable(),
  condition_text: z.string().trim().max(200).nullable(),
});

export const CardBenefitParseOutputSchema = z.object({
  benefits: z.array(CardBenefitDraftSchema).max(30),
});

export type CardBenefitDraft = z.infer<typeof CardBenefitDraftSchema>;
export type CardBenefitParseOutput = z.infer<typeof CardBenefitParseOutputSchema>;

export const CARD_BENEFIT_PARSER_SYSTEM_PROMPT =
  "너는 공개 카드 상품 혜택 안내 문구를 구조화된 JSON 배열로 정리하는 파서다. " +
  "입력 문구에 명시된 혜택만 추출하고, 없는 조건이나 한도를 임의로 지어내지 마라. " +
  "각 혜택은 category(40자 이내 한국어 카테고리), title(100자 이내 혜택명), " +
  "benefit_type(discount | cashback | point | other 중 하나), " +
  "rate_or_amount(예: '10%', '월 5,000원', '1.5% 적립'), " +
  "monthly_limit(월 한도 문자열 또는 null), " +
  "min_spending(전월 실적 정수 원 단위 예: 300000 또는 null), " +
  "condition_text(건당 최소 결제·횟수 제한 등 부가 조건 또는 null) 필드로 구성하라. " +
  "반드시 지정된 JSON 스키마로만 응답하라.";

export function buildCardBenefitUserPrompt(rawText: string): string {
  return (
    "다음 공개 카드 혜택 안내 텍스트에서 개별 혜택 항목을 추출해 JSON으로 반환해줘.\n" +
    "혜택 안내 텍스트:\n" +
    rawText.trim()
  );
}

/**
 * 모델이 반환한 JSON 문자열(코드펜스 포함 허용)을 파싱하고 Zod 스키마로 검증한다.
 * 빈 문자열·공백만 있는 nullable 필드는 null로 정규화한다.
 */
export function parseCardBenefitOutputJson(rawText: string): CardBenefitDraft[] {
  const trimmed = rawText.trim();
  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(unwrapped);
  } catch {
    throw new Error("카드 혜택 파서 응답이 유효한 JSON 형식이 아닙니다.");
  }

  const wrapped = Array.isArray(parsed) ? { benefits: parsed } : parsed;
  if (wrapped && typeof wrapped === "object" && "benefits" in wrapped) {
    const rawBenefits = (wrapped as { benefits?: unknown }).benefits;
    if (Array.isArray(rawBenefits)) {
      for (const item of rawBenefits) {
        if (!item || typeof item !== "object") {
          continue;
        }
        const rec = item as Record<string, unknown>;
        if (typeof rec.monthly_limit === "string" && !rec.monthly_limit.trim()) {
          rec.monthly_limit = null;
        }
        if (rec.monthly_limit === undefined) {
          rec.monthly_limit = null;
        }
        if (typeof rec.condition_text === "string" && !rec.condition_text.trim()) {
          rec.condition_text = null;
        }
        if (rec.condition_text === undefined) {
          rec.condition_text = null;
        }
        if (rec.min_spending === undefined || rec.min_spending === "") {
          rec.min_spending = null;
        } else if (typeof rec.min_spending === "string") {
          const digits = rec.min_spending.replace(/[^\d]/g, "");
          rec.min_spending = digits ? Number.parseInt(digits, 10) : null;
        }
      }
    }
  }

  return CardBenefitParseOutputSchema.parse(wrapped).benefits;
}

/** 한국어 금액 표현("30만원", "10,000원", "1.5만원")을 원 단위 정수로 변환한다. */
function parseKoreanWonAmount(raw: string): number | null {
  const cleaned = raw.replace(/\s+/g, "").replace(/,/g, "");
  const manMatch = /^(\d+(?:\.\d+)?)만원?$/.exec(cleaned);
  if (manMatch) {
    return Math.round(Number(manMatch[1]) * 10_000);
  }
  const wonMatch = /^(\d+)원?$/.exec(cleaned);
  if (wonMatch) {
    return Number.parseInt(wonMatch[1], 10);
  }
  return null;
}

function inferBenefitType(line: string): CardBenefitDraft["benefit_type"] {
  if (/캐시백|환급/i.test(line)) {
    return "cashback";
  }
  if (/적립|포인트|마일리지/i.test(line)) {
    return "point";
  }
  if (/할인|청구할인|즉시할인/i.test(line)) {
    return "discount";
  }
  return "other";
}

function inferCategory(line: string): string {
  const colonMatch = /^\[?([가-힣A-Za-z0-9/·&\s]{1,20})\]?\s*[:\-–]/.exec(line);
  if (colonMatch) {
    return colonMatch[1].trim().slice(0, 40);
  }
  const keywordMap: Array<[RegExp, string]> = [
    [/편의점|마트|슈퍼|식비|음식|배달|외식/, "식비"],
    [/카페|커피|스타벅스|베이커리/, "카페"],
    [/대중교통|버스|지하철|택시|주유|철도|교통/, "교통"],
    [/통신|휴대폰|인터넷|요금/, "통신"],
    [/공과금|전기|가스|관리비/, "공과금"],
    [/쇼핑|백화점|온라인|이커머스/, "쇼핑"],
    [/병원|약국|의료/, "의료"],
    [/영화|OTT|스트리밍|구독|문화/, "문화"],
    [/여행|항공|호텔|해외/, "여행"],
  ];
  for (const [regex, cat] of keywordMap) {
    if (regex.test(line)) {
      return cat;
    }
  }
  return "기타";
}

/**
 * 모든 LLM(Gemini·Ollama)이 사용 불가할 때 사용하는 결정적 규칙 기반 파서.
 * 불릿/줄 단위로 할인·적립·캐시백 패턴이 감지된 문구에서 초안을 추출한다.
 */
export function parseCardBenefitsDeterministic(rawText: string): CardBenefitDraft[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s•·\-–*]+/, "").trim())
    .filter((l) => l.length >= 4);

  const drafts: CardBenefitDraft[] = [];

  for (const line of lines) {
    const rateMatch =
      /(\d+(?:\.\d+)?%\s*(?:청구\s*할인|즉시\s*할인|할인|적립|캐시백)?|\d{1,3}(?:,\d{3})+\s*원\s*(?:할인|적립|캐시백)?|\d+(?:\.\d+)?만원\s*(?:할인|적립|캐시백)?)/.exec(
        line,
      );
    if (!rateMatch) {
      continue;
    }

    const monthlyLimitMatch =
      /(?:월\s*(?:최대\s*)?(\d+(?:\.\d+)?만원|\d{1,3}(?:,\d{3})+원|\d+원)\s*(?:한도|까지)?|한도\s*월\s*(\d+(?:\.\d+)?만원|\d{1,3}(?:,\d{3})+원|\d+원))/.exec(
        line,
      );
    const monthlyLimitRaw = monthlyLimitMatch?.[1] ?? monthlyLimitMatch?.[2] ?? null;

    const minSpendingMatch =
      /(?:전월\s*실적|전월\s*이용금액|전월\s*이용실적)\s*(\d+(?:\.\d+)?만원|\d{1,3}(?:,\d{3})+원|\d+원)/.exec(
        line,
      );
    const minSpending = minSpendingMatch ? parseKoreanWonAmount(minSpendingMatch[1]) : null;

    const parenMatch = /\(([^)]{2,180})\)/.exec(line);
    const conditionText = parenMatch ? parenMatch[1].trim().slice(0, 200) : null;

    const titleBase = line.replace(/\([^)]*\)/g, "").trim();
    const title = (titleBase || line).slice(0, 100);

    const candidate: CardBenefitDraft = {
      category: inferCategory(line),
      title,
      benefit_type: inferBenefitType(line),
      rate_or_amount: rateMatch[1].trim().slice(0, 60),
      monthly_limit: monthlyLimitRaw ? `월 ${monthlyLimitRaw}`.slice(0, 60) : null,
      min_spending: minSpending,
      condition_text: conditionText,
    };

    const validated = CardBenefitDraftSchema.safeParse(candidate);
    if (validated.success) {
      drafts.push(validated.data);
    }
    if (drafts.length >= 30) {
      break;
    }
  }

  return drafts;
}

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

async function callGeminiCardBenefits(
  rawText: string,
  options: {
    model: string;
    apiKey?: string;
    temperature?: number;
    timeoutMs?: number;
    guardContext?: SanitizeGuardContext;
    generateImpl?: GeminiGenerateFn;
  },
): Promise<CardBenefitDraft[]> {
  assertSanitizedPayload({ raw_text: rawText }, options.guardContext);

  const apiKey = (options.apiKey ?? process.env.GEMINI_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new GeminiClientError("missing_key", "GEMINI_API_KEY 환경변수가 설정되지 않았습니다.", {
      model: options.model,
    });
  }

  const generateImpl = options.generateImpl ?? defaultGeminiGenerate;
  const temperature = Math.min(options.temperature ?? DEFAULT_GEMINI_TEMPERATURE, 0.2);
  const timeoutMs = options.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
  const responseJsonSchema = buildGeminiResponseJsonSchema(CardBenefitParseOutputSchema);
  const userPrompt = buildCardBenefitUserPrompt(rawText);

  let rawResponse: string;
  try {
    rawResponse = await generateImpl({
      apiKey,
      model: options.model,
      systemInstruction: CARD_BENEFIT_PARSER_SYSTEM_PROMPT,
      userPrompt,
      responseJsonSchema,
      temperature,
      timeoutMs,
    });
  } catch (error) {
    throw classifyGeminiError(error, options.model, apiKey);
  }

  if (!rawResponse || !rawResponse.trim()) {
    throw new GeminiClientError("invalid_output", `Gemini 응답이 비어 있습니다(${options.model}).`, {
      model: options.model,
    });
  }

  try {
    return parseCardBenefitOutputJson(rawResponse);
  } catch (error) {
    const safeMsg = redactApiKey(
      error instanceof Error ? error.message : "스키마 검증 실패",
      apiKey,
    );
    throw new GeminiClientError(
      "invalid_output",
      `Gemini 카드 혜택 응답 스키마 검증 실패(${options.model}): ${safeMsg}`,
      { model: options.model },
    );
  }
}

async function callOllamaCardBenefits(
  rawText: string,
  options: {
    baseUrl?: string;
    model?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<{ benefits: CardBenefitDraft[]; model: string }> {
  const baseUrl = (
    options.baseUrl ??
    process.env.OLLAMA_BASE_URL ??
    DEFAULT_OLLAMA_BASE_URL
  ).trim();
  const model = (options.model ?? process.env.OLLAMA_MODEL ?? DEFAULT_OLLAMA_MODEL).trim();
  const timeoutMs = options.timeoutMs ?? OLLAMA_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;

  const chatUrl = assertLoopbackUrl(`${baseUrl.replace(/\/+$/, "")}/api/chat`);

  const response = await fetchImpl(chatUrl.toString(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model,
      stream: false,
      format: "json",
      keep_alive: OLLAMA_KEEP_ALIVE,
      options: { temperature: 0 },
      messages: [
        { role: "system", content: CARD_BENEFIT_PARSER_SYSTEM_PROMPT },
        { role: "user", content: buildCardBenefitUserPrompt(rawText) },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`Ollama 응답 오류: ${response.status}`);
  }
  const data = (await response.json()) as { message?: { content?: unknown } };
  const content = typeof data.message?.content === "string" ? data.message.content.trim() : "";
  if (!content) {
    throw new Error("Ollama 응답이 비어 있습니다.");
  }

  const benefits = parseCardBenefitOutputJson(content);
  return { benefits, model };
}

export type ParseCardBenefitsOptions = {
  provider?: AiProviderMode;
  geminiModels?: string[];
  geminiApiKey?: string;
  geminiTimeoutMs?: number;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  ollamaTimeoutMs?: number;
  guardContext?: SanitizeGuardContext;
  geminiGenerateImpl?: GeminiGenerateFn;
  ollamaFetchImpl?: typeof fetch;
};

export type ParseCardBenefitsResult = {
  benefits: CardBenefitDraft[];
  source: AiExecutionSource;
  model: string;
  attempted_models: string[];
  review_notice: string;
};

/**
 * 공개 카드 혜택 안내 텍스트에서 `card_benefits` 등록용 초안 JSON 배열을 추출한다.
 * - 입력 텍스트에 금지 6대 항목이 포함되면 즉시 `SanitizeViolationError`로 차단한다.
 * - DB에는 어떤 변경도 수행하지 않는다.
 */
export async function parseCardBenefitsFromText(
  rawText: string,
  options: ParseCardBenefitsOptions = {},
): Promise<ParseCardBenefitsResult> {
  const normalized = rawText.trim();
  if (!normalized) {
    throw new Error("분석할 카드 혜택 텍스트가 비어 있습니다.");
  }
  if (normalized.length > MAX_CARD_BENEFIT_INPUT_CHARS) {
    throw new Error(
      `입력 텍스트가 최대 허용 길이(${MAX_CARD_BENEFIT_INPUT_CHARS}자)를 초과했습니다.`,
    );
  }

  // 1. 최우선 보안 가드 (금지 6대 항목 포함 시 폴백 없이 즉시 차단)
  assertSanitizedPayload({ raw_text: normalized }, options.guardContext);

  const providerMode = resolveAiProviderMode(options.provider);
  const attemptedModels: string[] = [];

  // 2. Gemini 무료 6모델 체인 시도
  if (providerMode === "auto" || providerMode === "gemini") {
    const models = options.geminiModels ?? parseGeminiModelsFromEnv();
    for (const model of models) {
      attemptedModels.push(`gemini:${model}`);
      try {
        const benefits = await callGeminiCardBenefits(normalized, {
          model,
          apiKey: options.geminiApiKey,
          timeoutMs: options.geminiTimeoutMs,
          guardContext: options.guardContext,
          generateImpl: options.geminiGenerateImpl,
        });
        return {
          benefits,
          source: "gemini",
          model,
          attempted_models: attemptedModels,
          review_notice: CARD_BENEFIT_DRAFT_NOTICE,
        };
      } catch (error) {
        if (error instanceof SanitizeViolationError) {
          throw error;
        }
        if (
          error instanceof GeminiClientError &&
          (error.kind === "missing_key" || error.kind === "auth")
        ) {
          break;
        }
      }
    }
  }

  // 3. 로컬 Ollama (루프백 강제) 폴백
  if (providerMode !== "template") {
    const ollamaModel = (
      options.ollamaModel ??
      process.env.OLLAMA_MODEL ??
      DEFAULT_OLLAMA_MODEL
    ).trim();
    attemptedModels.push(`ollama:${ollamaModel}`);
    try {
      const ollamaResult = await callOllamaCardBenefits(normalized, {
        baseUrl: options.ollamaBaseUrl,
        model: ollamaModel,
        timeoutMs: options.ollamaTimeoutMs,
        fetchImpl: options.ollamaFetchImpl,
      });
      return {
        benefits: ollamaResult.benefits,
        source: "ollama",
        model: ollamaResult.model,
        attempted_models: attemptedModels,
        review_notice: CARD_BENEFIT_DRAFT_NOTICE,
      };
    } catch {
      // Ollama 미기동·타임아웃·스키마 오류 시 결정적 규칙 파서로 폴백
    }
  }

  // 4. 결정적 규칙 파서 최종 폴백
  attemptedModels.push("template:deterministic");
  const benefits = parseCardBenefitsDeterministic(normalized);
  return {
    benefits,
    source: "template",
    model: "deterministic-template",
    attempted_models: attemptedModels,
    review_notice: CARD_BENEFIT_DRAFT_NOTICE,
  };
}
