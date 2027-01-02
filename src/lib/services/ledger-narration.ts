import { GoogleGenAI } from "@google/genai";
import Decimal from "decimal.js";

import {
  classifyGeminiError,
  DEFAULT_GEMINI_TIMEOUT_MS,
  GeminiClientError,
  parseGeminiModelsFromEnv,
  redactApiKey,
} from "@/lib/ai/gemini-client";
import {
  assertSanitizedPayload,
  SanitizeViolationError,
  type SanitizeGuardContext,
} from "@/lib/ai/sanitize";
import { ServiceError } from "@/lib/service-error";
import type { DeficitResponse } from "@/lib/services/deficit-response";
import {
  summarizeCardBalances,
  type MonthlySurplusAllocationResult,
} from "@/lib/services/surplus-allocation";
import { formatMoney } from "@/lib/utils/format";

export const DEFAULT_OLLAMA_BASE_URL = "http://127.0.0.1:11434";
export const DEFAULT_OLLAMA_MODEL = "qwen3.5:9b";
export const OLLAMA_TIMEOUT_MS = 30_000;
export const OLLAMA_KEEP_ALIVE = "5m";
export const NARRATION_MAX_CHARS = 800;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

const SYSTEM_PROMPT =
  "너는 가계부 분석 결과를 문장으로 풀어주는 도우미다. " +
  "입력된 규칙 결과(JSON)에 있는 수치만 사용해 3~5문장의 한국어 요약으로 바꿔라. " +
  "새로운 수치를 계산하거나, 새로운 조언·투자 권유·매매 권유를 하지 마라.";

export type NarrationSource = "gemini" | "llm" | "template";
export type NarrationProviderMode = "ollama" | "gemini" | "auto";

/** M3-6 결정사항: 서술 입력은 화면 집계 수준으로 한정한다 (원거래 행·계좌 식별자 제외). */
export type NarrationRuleSummary = {
  year: number;
  month: number;
  is_deficit: boolean;
  deficit: string;
  surplus: string;
  budget_overruns: Array<{
    category_key: string;
    budget: string;
    spent: string;
    overrun: string;
    usage_rate_percent: string;
  }>;
  top_increases: Array<{
    category_key: string;
    current: string;
    avg_3m: string;
    delta: string;
    change_rate_percent: string | null;
    is_new: boolean;
  }>;
  fixed_ratio_percent: string | null;
  subscription_monthly_total: string;
  subscription_names: string[];
  emergency_allocated: string;
  debts_allocated: string;
  /** 일반 카드대금(CARD_BALANCE) 잔액 합계 — 카드 이름·식별자는 포함하지 않는다 */
  card_balance_total: string;
  card_balance_count: number;
  pension_allocated: string;
  isa_allocated: string;
};

/**
 * M3-6 결정사항: 외부 전송 0을 코드 레벨에서 강제한다.
 * 루프백(127.0.0.1·localhost·::1)이 아닌 호스트는 호출 전에 거부한다.
 */
export function assertLoopbackUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ServiceError(422, "서술 서버 주소가 올바르지 않습니다.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ServiceError(422, "서술 서버는 http(s) 주소만 허용합니다.");
  }
  if (!LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) {
    throw new ServiceError(422, "서술 서버는 로컬(loopback) 주소만 허용합니다.");
  }
  return url;
}

function decimalText(value: Decimal): string {
  return value.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toString();
}

export function toNarrationRuleSummary(
  year: number,
  month: number,
  surplus: MonthlySurplusAllocationResult,
  deficit: DeficitResponse,
): NarrationRuleSummary {
  const cardBalances = summarizeCardBalances(surplus.debts.items);
  return {
    year,
    month,
    is_deficit: deficit.isDeficit,
    deficit: decimalText(deficit.deficit),
    surplus: decimalText(surplus.surplus),
    budget_overruns: deficit.budgetOverruns.items.map((item) => ({
      category_key: item.categoryKey,
      budget: decimalText(item.budget),
      spent: decimalText(item.spent),
      overrun: decimalText(item.overrun),
      usage_rate_percent: item.usageRatePercent.toString(),
    })),
    top_increases: deficit.topIncreases.items.map((item) => ({
      category_key: item.categoryKey,
      current: decimalText(item.current),
      avg_3m: decimalText(item.avg3m),
      delta: decimalText(item.delta),
      change_rate_percent: item.changeRatePercent?.toString() ?? null,
      is_new: item.isNew,
    })),
    fixed_ratio_percent: deficit.fixedExpense.fixedRatioPercent?.toString() ?? null,
    subscription_monthly_total: decimalText(deficit.subscriptions.monthlyTotal),
    subscription_names: deficit.subscriptions.items.map((item) => item.name),
    emergency_allocated: decimalText(surplus.emergency.allocated),
    debts_allocated: decimalText(surplus.debts.allocated),
    card_balance_total: decimalText(cardBalances.total),
    card_balance_count: cardBalances.count,
    pension_allocated: decimalText(surplus.pension.allocated),
    isa_allocated: decimalText(surplus.isa.allocated),
  };
}

/**
 * Gemini 외부 전송용 비식별 요약 변환 (G0-1 확정: 개별 구독명 제외, 구독 건수·월 합계만 유지).
 */
export function toGeminiSanitizedNarrationSummary(summary: NarrationRuleSummary) {
  const { subscription_names, ...rest } = summary;
  return {
    ...rest,
    subscription_count: subscription_names.length,
  };
}

export function buildNarrationUserPrompt(summary: NarrationRuleSummary | Record<string, unknown>): string {
  const year = typeof summary.year === "number" ? summary.year : "";
  const month = typeof summary.month === "number" ? summary.month : "";
  return (
    `다음 ${year}년 ${month}월 가계부 규칙 결과를 한국어로 3~5문장으로 풀어줘.\n` +
    `결과 JSON: ${JSON.stringify(summary)}`
  );
}

/** 한국어 조사 '으로'/'로'를 마지막 글자의 받침(종성)에 맞춰 선택한다. */
export function selectEuroParticle(word: string): "으로" | "로" {
  const trimmed = word.trim();
  if (!trimmed) return "으로";
  const lastChar = trimmed[trimmed.length - 1];
  const code = lastChar.charCodeAt(0);
  // 한글 완성형: 받침 없음(0) 또는 ㄹ 받침(8)이면 '로', 그 외 받침은 '으로'
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jongseong = (code - 0xac00) % 28;
    return jongseong === 0 || jongseong === 8 ? "로" : "으로";
  }
  // 숫자 읽기 기준: 0(영)·3(삼)·6(육)은 '으로', 나머지(ㄹ 받침 1·7·8 포함)는 '로'
  if (lastChar >= "0" && lastChar <= "9") {
    return lastChar === "0" || lastChar === "3" || lastChar === "6" ? "으로" : "로";
  }
  return "으로";
}

function formatWon(value: string): string {
  const num = Number(value);
  return Number.isFinite(num) ? formatMoney(num) : `${value}원`;
}

/** LLM 미기동·타임아웃·오류 시의 결정적 폴백 문장 (M3-6 결정사항). */
export function buildTemplateNarration(summary: NarrationRuleSummary): string {
  const head = summary.is_deficit
    ? `${summary.year}년 ${summary.month}월은 실소비 기준 ${formatWon(summary.deficit)} 적자입니다.`
    : `${summary.year}년 ${summary.month}월은 실소비 기준 적자가 아닙니다.`;
  const overrun = summary.budget_overruns[0];
  const overrunText = overrun
    ? ` 예산 초과 항목은 ${overrun.category_key} 1건(${formatWon(overrun.overrun)} 초과, 사용률 ${overrun.usage_rate_percent}%)입니다.`
    : " 예산을 초과한 항목이 없습니다.";
  const increase = summary.top_increases[0];
  const increaseText = increase
    ? ` 직전 3개월 평균 대비 증가가 가장 큰 카테고리는 ${increase.category_key}(${formatWon(increase.delta)} 증가)입니다.`
    : "";
  const fixedText =
    summary.fixed_ratio_percent != null ? ` 고정비 비중은 ${summary.fixed_ratio_percent}%입니다.` : "";
  const lastSubscription = summary.subscription_names[summary.subscription_names.length - 1];
  const subscriptionText =
    summary.subscription_names.length > 0 && lastSubscription
      ? ` 구독은 ${summary.subscription_names.join("·")}${selectEuroParticle(lastSubscription)} 월 합계 ${formatWon(summary.subscription_monthly_total)}입니다.`
      : "";
  const cardBalanceText =
    summary.card_balance_count > 0
      ? ` 일반 카드대금 ${summary.card_balance_count}건 ${formatWon(summary.card_balance_total)}은 다음 결제일에 납부 예정이라 고금리 상환 대상에서 제외됩니다.`
      : "";
  return `${head}${overrunText}${increaseText}${fixedText}${subscriptionText}${cardBalanceText}`;
}

export type NarrationResult = {
  text: string;
  source: NarrationSource;
  model?: string;
};

export type GeminiNarrationGenerateFn = (params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  timeoutMs: number;
}) => Promise<string>;

export type NarrationDependencies = {
  provider?: NarrationProviderMode;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  geminiApiKey?: string;
  geminiModels?: string[];
  geminiTimeoutMs?: number;
  geminiGenerateImpl?: GeminiNarrationGenerateFn;
  guardContext?: SanitizeGuardContext;
};

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function resolveNarrationProvider(override?: NarrationProviderMode): NarrationProviderMode {
  const candidate = (
    override ??
    readEnv("LEDGER_NARRATION_PROVIDER") ??
    readEnv("AI_PROVIDER") ??
    "ollama"
  ).toLowerCase();
  if (candidate === "gemini" || candidate === "auto" || candidate === "ollama") {
    return candidate;
  }
  return "ollama";
}

async function defaultGeminiTextGenerate(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  timeoutMs: number;
}): Promise<string> {
  const ai = new GoogleGenAI({ apiKey: params.apiKey });
  const response = await ai.models.generateContent({
    model: params.model,
    contents: params.userPrompt,
    config: {
      systemInstruction: params.systemInstruction,
      temperature: 0,
      abortSignal: AbortSignal.timeout(params.timeoutMs),
    },
  });
  return response.text ?? "";
}

function clampNarration(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > NARRATION_MAX_CHARS ? trimmed.slice(0, NARRATION_MAX_CHARS) : trimmed;
}

async function tryGeminiNarration(
  summary: NarrationRuleSummary,
  dependencies: NarrationDependencies,
): Promise<NarrationResult | null> {
  const sanitized = toGeminiSanitizedNarrationSummary(summary);
  // 외부 전송 직전 3중 비식별 가드 강제 (위반 시 폴백 없이 즉시 차단)
  assertSanitizedPayload(sanitized, dependencies.guardContext);

  const apiKey = (dependencies.geminiApiKey ?? readEnv("GEMINI_API_KEY") ?? "").trim();
  if (!apiKey) {
    return null;
  }

  const models = dependencies.geminiModels ?? parseGeminiModelsFromEnv();
  const timeoutMs = dependencies.geminiTimeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
  const generateImpl = dependencies.geminiGenerateImpl ?? defaultGeminiTextGenerate;
  const userPrompt = buildNarrationUserPrompt(sanitized);

  for (const model of models) {
    try {
      const raw = await generateImpl({
        apiKey,
        model,
        systemInstruction: SYSTEM_PROMPT,
        userPrompt,
        timeoutMs,
      });
      const content = clampNarration(raw);
      if (content) {
        return { text: content, source: "gemini", model };
      }
    } catch (error) {
      if (error instanceof SanitizeViolationError) {
        throw error;
      }
      const classified = classifyGeminiError(error, model, apiKey);
      // 단락 규칙: 인증 오류(401/403)는 나머지 Gemini 모델을 건너뛰고 즉시 로컬 폴백
      if (classified instanceof GeminiClientError && classified.kind === "auth") {
        redactApiKey(classified.message, apiKey);
        return null;
      }
    }
  }

  return null;
}

export async function narrateRuleSummary(
  summary: NarrationRuleSummary,
  dependencies: NarrationDependencies = {},
): Promise<NarrationResult> {
  const provider = resolveNarrationProvider(dependencies.provider);

  // 1. Gemini 6모델 체인 (provider="gemini" | "auto"일 때만 외부 호출)
  if (provider === "gemini" || provider === "auto") {
    const geminiResult = await tryGeminiNarration(summary, dependencies);
    if (geminiResult) {
      return geminiResult;
    }
  }

  // 2. 로컬 Ollama (루프백 강제 — 기존 M3-6 정책 100% 보존)
  const baseUrl = dependencies.baseUrl ?? readEnv("OLLAMA_BASE_URL") ?? DEFAULT_OLLAMA_BASE_URL;
  const model = dependencies.model ?? readEnv("OLLAMA_MODEL") ?? DEFAULT_OLLAMA_MODEL;
  const timeoutMs = dependencies.timeoutMs ?? OLLAMA_TIMEOUT_MS;
  const fetchImpl = dependencies.fetchImpl ?? fetch;

  let chatUrl: URL;
  try {
    chatUrl = assertLoopbackUrl(`${baseUrl.replace(/\/+$/, "")}/api/chat`);
  } catch {
    return { text: buildTemplateNarration(summary), source: "template" };
  }

  try {
    const response = await fetchImpl(chatUrl.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model,
        stream: false,
        keep_alive: OLLAMA_KEEP_ALIVE,
        options: { temperature: 0 },
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: buildNarrationUserPrompt(summary) },
        ],
      }),
    });
    if (!response.ok) {
      throw new Error(`LLM 응답 오류: ${response.status}`);
    }
    const data = (await response.json()) as {
      message?: { content?: unknown };
    };
    const content = typeof data.message?.content === "string" ? clampNarration(data.message.content) : "";
    if (!content) {
      throw new Error("LLM 응답이 비어 있습니다.");
    }
    return {
      text: content,
      source: "llm",
      model,
    };
  } catch {
    return { text: buildTemplateNarration(summary), source: "template" };
  }
}
