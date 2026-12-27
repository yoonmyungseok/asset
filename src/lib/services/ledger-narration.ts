import Decimal from "decimal.js";

import { ServiceError } from "@/lib/service-error";
import type { DeficitResponse } from "@/lib/services/deficit-response";
import type { MonthlySurplusAllocationResult } from "@/lib/services/surplus-allocation";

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

export type NarrationSource = "llm" | "template";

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
    pension_allocated: decimalText(surplus.pension.allocated),
    isa_allocated: decimalText(surplus.isa.allocated),
  };
}

export function buildNarrationUserPrompt(summary: NarrationRuleSummary): string {
  return (
    `다음 ${summary.year}년 ${summary.month}월 가계부 규칙 결과를 한국어로 3~5문장으로 풀어줘.\n` +
    `결과 JSON: ${JSON.stringify(summary)}`
  );
}

/** LLM 미기동·타임아웃·오류 시의 결정적 폴백 문장 (M3-6 결정사항). */
export function buildTemplateNarration(summary: NarrationRuleSummary): string {
  const head = summary.is_deficit
    ? `${summary.year}년 ${summary.month}월은 실소비 기준 ${summary.deficit}원 적자입니다.`
    : `${summary.year}년 ${summary.month}월은 실소비 기준 적자가 아닙니다.`;
  const overrun = summary.budget_overruns[0];
  const overrunText = overrun
    ? ` 예산 초과 항목은 ${overrun.category_key} 1건(${overrun.overrun}원 초과, 사용률 ${overrun.usage_rate_percent}%)입니다.`
    : " 예산을 초과한 항목이 없습니다.";
  const increase = summary.top_increases[0];
  const increaseText = increase
    ? ` 직전 3개월 평균 대비 증가가 가장 큰 카테고리는 ${increase.category_key}(${increase.delta}원 증가)입니다.`
    : "";
  const fixedText =
    summary.fixed_ratio_percent != null ? ` 고정비 비중은 ${summary.fixed_ratio_percent}%입니다.` : "";
  const subscriptionText =
    summary.subscription_names.length > 0
      ? ` 구독은 ${summary.subscription_names.join("·")}으로 월 합계 ${summary.subscription_monthly_total}원입니다.`
      : "";
  return `${head}${overrunText}${increaseText}${fixedText}${subscriptionText}`;
}

export type NarrationResult = {
  text: string;
  source: NarrationSource;
};

export type NarrationDependencies = {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
};

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

export async function narrateRuleSummary(
  summary: NarrationRuleSummary,
  dependencies: NarrationDependencies = {},
): Promise<NarrationResult> {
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
    const content = typeof data.message?.content === "string" ? data.message.content.trim() : "";
    if (!content) {
      throw new Error("LLM 응답이 비어 있습니다.");
    }
    return {
      text: content.length > NARRATION_MAX_CHARS ? content.slice(0, NARRATION_MAX_CHARS) : content,
      source: "llm",
    };
  } catch {
    return { text: buildTemplateNarration(summary), source: "template" };
  }
}
