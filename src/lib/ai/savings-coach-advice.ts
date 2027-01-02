/**
 * 목표 코치(`/asset-coach`) AI 조언 오케스트레이터.
 *
 * - 3중 비식별 보안 가드(Fail-Closed): DB 계좌명·금융사명·카드명·부채명·실명·식별자 포함 시 즉시 차단한다.
 * - SHA-256 입력 해시 파일 캐시(`data/ai-cache/savings-coach-YYYY-MM.json`)로 동일 입력 재호출을 방지한다.
 * - 다단계 폴백: Gemini 무료 6모델 체인(401/403 단락) → 로컬 Ollama(루프백 강제) → 결정적 템플릿 폴백.
 */
import { GoogleGenAI } from "@google/genai";
import Decimal from "decimal.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

import type { PrismaClient } from "@/generated/prisma/client";
import {
  computePayloadHash,
  getDefaultAiCacheDir,
  type AiExecutionSource,
} from "@/lib/ai/cache";
import {
  classifyGeminiError,
  DEFAULT_GEMINI_TEMPERATURE,
  DEFAULT_GEMINI_TIMEOUT_MS,
  GeminiClientError,
  parseGeminiModelsFromEnv,
  redactApiKey,
  type GeminiGenerateFn,
} from "@/lib/ai/gemini-client";
import { resolveAiProviderMode, type AiProviderMode } from "@/lib/ai/provider";
import {
  assertSanitizedPayload,
  estimatePromptTokens,
  SanitizeViolationError,
  type SanitizeGuardContext,
} from "@/lib/ai/sanitize";
import { buildGeminiResponseJsonSchema } from "@/lib/ai/schema";
import { toDecimal } from "@/lib/decimal";
import { ServiceError } from "@/lib/service-error";
import { getMonthlyBudgetPerformanceByBasis } from "@/lib/services/budgets";
import { aggregateMonthExpenseBreakdown } from "@/lib/services/ledger-comparison";
import {
  assertLoopbackUrl,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  OLLAMA_KEEP_ALIVE,
  OLLAMA_TIMEOUT_MS,
} from "@/lib/services/ledger-narration";
import { getSavingsCoach } from "@/lib/services/savings-coach";
import { getSavingsGoal } from "@/lib/services/savings-goal";
import { applySqliteDateRange, monthSqliteDateBounds } from "@/lib/sqlite-date-filter";
import { formatMoney } from "@/lib/utils/format";
import { getKstDateString } from "@/lib/utils/kst-date";
import type {
  SavingsCoachAdvice,
  SavingsCoachPaceStatus,
  SavingsGoalForecast,
  SavingsGoalPurpose,
} from "@/types/api";

export const SAVINGS_COACH_ADVICE_DISCLAIMER =
  "입력된 목표·예산·이체 집계 수치 기반의 참고용 조언이며 투자 자문이나 금융상품 권유가 아닙니다.";

export const SAVINGS_GOAL_PURPOSE_LABELS: Record<SavingsGoalPurpose, string> = {
  housing: "주택 자금",
  retirement: "노후·은퇴 자금",
  emergency: "비상금",
  family: "결혼·자녀 자금",
  general: "일반 자산 증식",
};

const SAVINGS_COACH_SYSTEM_PROMPT = [
  "너는 개인 자산 관리 앱의 목표 저축 코치다.",
  "입력된 비식별 JSON 수치만 근거로 한국어 JSON 응답을 작성한다.",
  "규칙:",
  "1) 입력 JSON에 없는 금액·비율·날짜를 지어내거나 추측하지 마라.",
  "2) 특정 금융상품·종목의 매수/매도나 투자 수익률을 권유·보장하지 마라.",
  "3) goal.purpose가 설정되어 있으면 목적에 맞는 유동성·만기·계좌 유형(예: 주택 자금이면 중도인출 패널티가 있는 연금 계좌 구분 및 만기 임박 시 변동성 관리, 비상금이면 즉시 유동성 우선, 노후 자금이면 장기 적립·세제 계좌 활용) 관점을 반영하라.",
  "4) progress.forecast가 insufficient_history 또는 non_positive_pace이면 과도한 달성 시점 추정 대신 이체 기록 보완이나 적립 흐름 점검을 안내하라.",
  "5) action_items는 1~3개의 구체적이고 실행 가능한 행동으로 작성하라.",
  "6) 반드시 지정된 JSON 스키마만 출력하고 마크다운 코드펜스나 부가 설명을 붙이지 마라.",
].join("\n");

export const SavingsCoachAdviceActionItemSchema = z.object({
  priority: z.number().int().min(1).max(3),
  title: z.string().min(1).max(120),
  detail: z.string().min(1).max(400),
  expected_monthly_effect: z.string().min(1).max(120).optional(),
});

export const SavingsCoachAdviceSchema = z.object({
  headline: z.string().min(1).max(200),
  pace_status: z.enum(["ahead", "on_track", "behind", "reached", "insufficient_data"]),
  summary: z.string().min(1).max(700),
  action_items: z.array(SavingsCoachAdviceActionItemSchema).min(1).max(3),
  watchouts: z.array(z.string().min(1).max(250)).max(2),
  disclaimer: z.string().min(1).max(300),
});

/**
 * 외부 LLM 전송용 비식별 목표 코치 페이로드.
 * 모든 금액 문자열 키는 sanitize.ts의 NUMERIC_AMOUNT_KEY_PATTERN 허용 접미사를 사용한다.
 */
export type SanitizedSavingsCoachPayload = {
  schema_version: "1.0";
  as_of_date: string;
  period_key: string;
  goal: {
    target_amount: string;
    target_month: string;
    months_left: number;
    purpose: SavingsGoalPurpose | null;
    purpose_label: string | null;
    included_account_count: number;
    included_account_types: Record<string, number>;
  };
  progress: {
    current_amount: string;
    remaining_amount: string;
    progress_percent: number;
    required_monthly_amount: string | null;
    monthly_pace_amount: string | null;
    estimated_month: string | null;
    forecast: SavingsGoalForecast;
    is_behind_target: boolean;
  };
  baseline_cashflow: {
    month: string;
    income_amount: string;
    net_expense_amount: string;
    is_deficit: boolean;
    surplus_amount: string;
    deficit_amount: string;
    budget_overruns: Array<{
      category: string;
      budget: string;
      spent: string;
      overrun: string;
    }>;
  };
  coach_history: {
    active_proposal_month: string | null;
    active_proposal_categories: string[];
    comparison: {
      month: string;
      baseline_month: string | null;
      baseline_amount: string | null;
      actual_amount: string | null;
      difference_amount: string | null;
      status: "compared" | "insufficient_data" | "accounts_changed";
    } | null;
  };
};

export type CachedSavingsCoachAdviceEntry = {
  schema_version: "1.0";
  period_key: string;
  input_hash: string;
  source: AiExecutionSource;
  model: string;
  attempted_models: string[];
  created_at: string;
  advice: SavingsCoachAdvice;
};

export type GenerateSavingsCoachAdviceOptions = {
  provider?: AiProviderMode;
  geminiModels?: string[];
  geminiApiKey?: string;
  geminiTimeoutMs?: number;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  ollamaTimeoutMs?: number;
  guardContext?: SanitizeGuardContext;
  useCache?: boolean;
  force?: boolean;
  cacheDir?: string;
  cacheTemplateFallback?: boolean;
  geminiGenerateImpl?: GeminiGenerateFn;
  ollamaFetchImpl?: typeof fetch;
  now?: Date;
};

export type GenerateSavingsCoachAdviceResult = {
  advice: SavingsCoachAdvice;
  source: AiExecutionSource;
  model: string;
  attempted_models: string[];
  cached: boolean;
  input_hash: string;
  period_key: string;
  created_at: string;
};

function monthIndex(month: string): number {
  const [year, value] = month.split("-").map(Number);
  return year * 12 + value - 1;
}

function shiftMonth(month: string, offset: number): string {
  const [year, value] = month.split("-").map(Number);
  return new Date(Date.UTC(year, value - 1 + offset, 1)).toISOString().slice(0, 7);
}

function formatWon(amount: string): string {
  const num = Number(amount);
  return Number.isFinite(num) ? formatMoney(num) : `${amount}원`;
}

function sanitizeFileSegment(segment: string): string {
  return segment.replace(/[^a-zA-Z0-9_-]/g, "_");
}

export function resolveSavingsCoachCacheFilePath(
  periodKey: string,
  cacheDir: string = getDefaultAiCacheDir(),
): string {
  return path.join(cacheDir, `savings-coach-${sanitizeFileSegment(periodKey)}.json`);
}

export function readCachedSavingsCoachAdvice(options: {
  periodKey: string;
  expectedInputHash?: string;
  cacheDir?: string;
}): CachedSavingsCoachAdviceEntry | null {
  const filePath = resolveSavingsCoachCacheFilePath(options.periodKey, options.cacheDir);
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<CachedSavingsCoachAdviceEntry>;
    if (
      parsed.schema_version !== "1.0" ||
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
    const advice = SavingsCoachAdviceSchema.parse(parsed.advice);
    return {
      schema_version: "1.0",
      period_key: parsed.period_key,
      input_hash: parsed.input_hash,
      source: parsed.source,
      model: parsed.model,
      attempted_models: parsed.attempted_models.filter((item): item is string => typeof item === "string"),
      created_at: parsed.created_at,
      advice,
    };
  } catch {
    return null;
  }
}

export function writeCachedSavingsCoachAdvice(
  entry: CachedSavingsCoachAdviceEntry,
  cacheDir: string = getDefaultAiCacheDir(),
): string {
  mkdirSync(cacheDir, { recursive: true });
  const filePath = resolveSavingsCoachCacheFilePath(entry.period_key, cacheDir);
  writeFileSync(filePath, JSON.stringify(entry, null, 2), "utf8");
  return filePath;
}

export function parseSavingsCoachAdviceJson(rawText: string): SavingsCoachAdvice {
  const trimmed = rawText.trim();
  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(unwrapped);
  } catch {
    throw new Error("AI 조언 응답이 유효한 JSON 형식이 아닙니다.");
  }

  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const record = parsed as Record<string, unknown>;
    if (typeof record.disclaimer !== "string" || !record.disclaimer.trim()) {
      record.disclaimer = SAVINGS_COACH_ADVICE_DISCLAIMER;
    }
    if (!Array.isArray(record.watchouts)) {
      record.watchouts = [];
    }
  }

  return SavingsCoachAdviceSchema.parse(parsed);
}

export function buildSavingsCoachUserPrompt(payload: SanitizedSavingsCoachPayload): string {
  return (
    `다음 ${payload.period_key} 기준 목표 코치 비식별 집계 JSON을 바탕으로 맞춤 코칭 조언을 JSON 스키마에 맞춰 작성해 줘.\n` +
    `집계 JSON:\n${JSON.stringify(payload)}`
  );
}

/**
 * DB에서 목표 진행 현황·월간 행동·직전 완료 월 현금흐름/예산 초과를 수집해
 * 비식별 페이로드와 SanitizeGuardContext를 함께 생성한다.
 */
export async function buildSanitizedSavingsCoachPayload(
  db: PrismaClient,
  options: { now?: Date; redactNames?: string[] } = {},
): Promise<{
  payload: SanitizedSavingsCoachPayload;
  guardContext: SanitizeGuardContext;
  estimated_tokens: number;
}> {
  const now = options.now ?? new Date();
  const asOfDate = getKstDateString(now);
  const periodKey = asOfDate.slice(0, 7);
  const baselineMonth = shiftMonth(periodKey, -1);
  const [baselineYear, baselineMonthNum] = baselineMonth.split("-").map(Number);

  const [goalData, coachData, allAccounts, allCards, allLiabilities, budgetPerf, expenseBreakdown, incomeAgg] =
    await Promise.all([
      db.$transaction((tx) => getSavingsGoal(tx, now)),
      db.$transaction((tx) => getSavingsCoach(tx, now)),
      db.account.findMany({ include: { account_type: true }, orderBy: { id: "asc" } }),
      db.card.findMany({ select: { name: true, institution: true, last_four: true } }),
      db.liability.findMany({ select: { name: true, institution: true } }),
      db.$transaction((tx) => getMonthlyBudgetPerformanceByBasis(tx, baselineYear, baselineMonthNum, "net")),
      aggregateMonthExpenseBreakdown(db, baselineYear, baselineMonthNum),
      (async () => {
        const { from, to } = monthSqliteDateBounds(baselineYear, baselineMonthNum);
        return db.ledgerTransaction.aggregate({
          where: await applySqliteDateRange({ type: "income" }, "ledger_transactions", from, to, db),
          _sum: { amount: true },
        });
      })(),
    ]);

  if (!goalData.goal) {
    throw new ServiceError(422, "먼저 모으기 목표를 설정해 주세요.");
  }
  if (!goalData.progress) {
    throw new ServiceError(422, "포함 계좌 중 사용할 수 없는 계좌가 있어 조언을 생성할 수 없습니다. 목표 계좌를 다시 선택해 주세요.");
  }

  const guardContext: SanitizeGuardContext = {
    dbInstitutions: [
      ...allAccounts.map((a) => a.institution ?? ""),
      ...allCards.map((c) => c.institution ?? ""),
      ...allLiabilities.map((l) => l.institution ?? ""),
    ].filter(Boolean),
    dbAccountNames: allAccounts.map((a) => a.name),
    dbCardNames: allCards.map((c) => c.name),
    dbLiabilityNames: allLiabilities.map((l) => l.name),
    dbCardLastFours: allCards.map((c) => c.last_four ?? "").filter(Boolean),
    redactNames: options.redactNames,
  };

  const selectedIdSet = new Set(goalData.goal.account_ids);
  const includedAccountTypes: Record<string, number> = {};
  for (const account of allAccounts) {
    if (!selectedIdSet.has(account.id)) continue;
    const code = account.account_type.code.toLowerCase();
    includedAccountTypes[code] = (includedAccountTypes[code] ?? 0) + 1;
  }

  const incomeTotal = toDecimal(incomeAgg._sum.amount).floor();
  const netExpenseTotal = expenseBreakdown.net_expense.floor();
  const diff = incomeTotal.minus(netExpenseTotal);
  const isDeficit = diff.lt(0);
  const surplusAmount = isDeficit ? "0" : diff.toFixed(0);
  const deficitAmount = isDeficit ? diff.abs().toFixed(0) : "0";

  const purpose = goalData.goal.purpose ?? null;
  const monthsLeft = Math.max(0, monthIndex(goalData.goal.target_month) - monthIndex(periodKey));
  const isBehindTarget =
    goalData.progress.estimated_month !== null &&
    goalData.progress.estimated_month > goalData.goal.target_month;

  const activeProposal = coachData.current_proposal ?? coachData.proposal;
  const rawComparison = coachData.comparison;

  const payload: SanitizedSavingsCoachPayload = {
    schema_version: "1.0",
    as_of_date: asOfDate,
    period_key: periodKey,
    goal: {
      target_amount: goalData.goal.target_amount,
      target_month: goalData.goal.target_month,
      months_left: monthsLeft,
      purpose,
      purpose_label: purpose ? SAVINGS_GOAL_PURPOSE_LABELS[purpose] : null,
      included_account_count: goalData.goal.account_ids.length,
      included_account_types: includedAccountTypes,
    },
    progress: {
      current_amount: goalData.progress.current_amount,
      remaining_amount: goalData.progress.remaining_amount,
      progress_percent: goalData.progress.progress_percent,
      required_monthly_amount: goalData.progress.required_monthly_amount,
      monthly_pace_amount: goalData.progress.monthly_pace,
      estimated_month: goalData.progress.estimated_month,
      forecast: goalData.progress.forecast,
      is_behind_target: isBehindTarget,
    },
    baseline_cashflow: {
      month: baselineMonth,
      income_amount: incomeTotal.toFixed(0),
      net_expense_amount: netExpenseTotal.toFixed(0),
      is_deficit: isDeficit,
      surplus_amount: surplusAmount,
      deficit_amount: deficitAmount,
      budget_overruns: budgetPerf.items
        .filter((item) => item.is_overrun)
        .slice(0, 5)
        .map((item) => ({
          category: item.category_name,
          budget: item.budget.toFixed(0),
          spent: item.spent.toFixed(0),
          overrun: item.overrun.toFixed(0),
        })),
    },
    coach_history: {
      active_proposal_month: activeProposal?.action_month ?? null,
      active_proposal_categories: activeProposal
        ? (activeProposal.actions as Array<{ category: string }>).map((a) => a.category)
        : [],
      comparison: rawComparison
        ? {
            month: rawComparison.month,
            baseline_month: rawComparison.baseline_month ?? null,
            baseline_amount: rawComparison.baseline,
            actual_amount: rawComparison.actual,
            difference_amount: rawComparison.difference,
            status: rawComparison.status as "compared" | "insufficient_data" | "accounts_changed",
          }
        : null,
    },
  };

  // 페이로드 구성 직후 3중 비식별 가드 검증
  assertSanitizedPayload(payload, guardContext);

  return {
    payload,
    guardContext,
    estimated_tokens: estimatePromptTokens(payload),
  };
}

function inferPaceStatus(payload: SanitizedSavingsCoachPayload): SavingsCoachPaceStatus {
  const { progress, goal } = payload;
  if (progress.forecast === "reached") return "reached";
  if (progress.forecast === "insufficient_history") return "insufficient_data";
  if (progress.forecast === "non_positive_pace" || progress.forecast === "out_of_range") return "behind";
  if (progress.estimated_month && progress.estimated_month > goal.target_month) return "behind";
  if (progress.estimated_month && progress.estimated_month < goal.target_month) return "ahead";
  return "on_track";
}

/**
 * 모든 LLM(Gemini·Ollama)이 사용 불가할 때 반환하는 결정적 규칙 기반 목표 코치 조언.
 */
export function buildTemplateSavingsCoachAdvice(
  payload: SanitizedSavingsCoachPayload,
): SavingsCoachAdvice {
  const { goal, progress, baseline_cashflow, coach_history } = payload;
  const paceStatus = inferPaceStatus(payload);
  const purposePrefix = goal.purpose_label ? `[${goal.purpose_label}] ` : "";

  let headline: string;
  if (paceStatus === "reached") {
    headline = `${purposePrefix}목표 금액 ${formatWon(goal.target_amount)}을 이미 달성했습니다.`;
  } else if (paceStatus === "insufficient_data") {
    headline = `${purposePrefix}현재 달성률 ${progress.progress_percent}%이며, 최근 3개월 이체 기록이 쌓이면 예상 달성월을 확인할 수 있습니다.`;
  } else if (paceStatus === "behind") {
    headline = `${purposePrefix}현재 속도로는 목표월(${goal.target_month})보다 늦어질 전망이어서 월 적립액 보강이 필요합니다.`;
  } else if (paceStatus === "ahead") {
    headline = `${purposePrefix}현재 달성률 ${progress.progress_percent}%로 목표월(${goal.target_month})보다 앞선 속도입니다.`;
  } else {
    headline = `${purposePrefix}현재 달성률 ${progress.progress_percent}%로 목표월(${goal.target_month}) 일정에 맞춰 진행 중입니다.`;
  }

  const summaryParts: string[] = [
    `${payload.as_of_date} 기준 현재 적립액은 ${formatWon(progress.current_amount)}(달성률 ${progress.progress_percent}%), 남은 금액은 ${formatWon(progress.remaining_amount)}입니다.`,
  ];
  if (progress.required_monthly_amount) {
    summaryParts.push(
      `목표월(${goal.target_month})까지 남은 ${goal.months_left}개월 기준 필요 월 적립액은 ${formatWon(progress.required_monthly_amount)}입니다.`,
    );
  }
  if (progress.monthly_pace_amount !== null) {
    summaryParts.push(
      `최근 완료 3개월 반복 순적립 속도는 월 ${formatWon(progress.monthly_pace_amount)}입니다.`,
    );
  }
  if (baseline_cashflow.is_deficit) {
    summaryParts.push(
      `직전 완료 월(${baseline_cashflow.month})은 실소비 기준 ${formatWon(baseline_cashflow.deficit_amount)} 적자였습니다.`,
    );
  } else if (Number(baseline_cashflow.surplus_amount) > 0) {
    summaryParts.push(
      `직전 완료 월(${baseline_cashflow.month})은 실소비 기준 ${formatWon(baseline_cashflow.surplus_amount)} 흑자였습니다.`,
    );
  }

  const actionItems: SavingsCoachAdvice["action_items"] = [];

  if (baseline_cashflow.budget_overruns.length > 0) {
    const top = baseline_cashflow.budget_overruns[0];
    actionItems.push({
      priority: 1,
      title: `${top.category} 지출을 예산 이내로 조정`,
      detail: `${baseline_cashflow.month} ${top.category} 실소비가 ${formatWon(top.spent)}으로 예산(${formatWon(top.budget)})을 ${formatWon(top.overrun)} 초과했습니다. 초과분을 줄여 목표 계좌 적립에 보태 보세요.`,
      expected_monthly_effect: `월 최대 ${formatWon(top.overrun)} 여력 확보`,
    });
  }

  if (
    progress.required_monthly_amount !== null &&
    progress.monthly_pace_amount !== null &&
    new Decimal(progress.required_monthly_amount).gt(progress.monthly_pace_amount)
  ) {
    const gap = new Decimal(progress.required_monthly_amount)
      .minus(progress.monthly_pace_amount)
      .toFixed(0);
    actionItems.push({
      priority: actionItems.length === 0 ? 1 : 2,
      title: "부족한 월 적립액 격차 보완",
      detail: `필요 월 적립액(${formatWon(progress.required_monthly_amount)}) 대비 최근 순적립 속도(${formatWon(progress.monthly_pace_amount)})가 월 ${formatWon(gap)} 부족합니다. 자동이체 금액 상향이나 목표월 재조정을 검토해 보세요.`,
      expected_monthly_effect: `월 ${formatWon(gap)} 추가 적립 필요`,
    });
  } else if (progress.forecast === "insufficient_history") {
    actionItems.push({
      priority: actionItems.length === 0 ? 1 : 2,
      title: "목표 계좌 정기 이체 기록 유지",
      detail: "최근 완료 3개월 모두 목표 계좌 안팎의 이체 기록이 있어야 예상 달성월이 계산됩니다. 가계부에 월 적립 이체를 꾸준히 기록해 주세요.",
    });
  }

  // 목적별 맞춤 행동 항목 (대소문자 무관하게 계좌 유형 코드 판별)
  const normalizedTypeCounts = new Map(
    Object.entries(goal.included_account_types).map(([code, count]) => [code.toLowerCase(), count]),
  );
  const hasPensionAccount =
    (normalizedTypeCounts.get("irp") ?? 0) > 0 ||
    (normalizedTypeCounts.get("pension_savings") ?? 0) > 0 ||
    (normalizedTypeCounts.get("dc_pension") ?? 0) > 0;
  const hasIsaAccount =
    (normalizedTypeCounts.get("isa") ?? 0) > 0 ||
    (normalizedTypeCounts.get("productive_isa") ?? 0) > 0;

  if (goal.purpose === "housing" && actionItems.length < 3) {
    actionItems.push({
      priority: Math.min(3, actionItems.length + 1),
      title: "주택 자금 유동성·만기 일정 점검",
      detail:
        goal.months_left <= 24
          ? `목표월까지 ${goal.months_left}개월 남아 있어 계약금·잔금 시점에 맞춰 변동성이 큰 자산 비중을 점차 현금성 안전자산으로 전환하는 계획을 점검하세요.`
          : "목표 매수 시점과 ISA 3년 의무가입기간 만기가 맞는지 미리 확인하고, 중도인출 패널티가 있는 자금은 주택 자금과 분리해 관리하세요.",
    });
  } else if (goal.purpose === "emergency" && actionItems.length < 3) {
    actionItems.push({
      priority: Math.min(3, actionItems.length + 1),
      title: "비상금 즉시 인출 가능 비중 확인",
      detail: "비상금은 급전 시 원금 손실 없이 바로 인출할 수 있어야 하므로 입출금·CMA·단기 예금 등 현금성 계좌 중심으로 유지하세요.",
    });
  } else if (goal.purpose === "retirement" && actionItems.length < 3) {
    actionItems.push({
      priority: Math.min(3, actionItems.length + 1),
      title: "장기 적립 페이스와 세제 혜택 계좌 유지",
      detail: "노후 자금은 장기 복리와 세액공제 효과가 중요하므로 연금저축·IRP·ISA 납입 흐름을 끊기지 않게 유지하세요.",
    });
  }

  if (actionItems.length === 0) {
    actionItems.push({
      priority: 1,
      title: "현재 적립 페이스와 예산 관리 유지",
      detail: `목표 달성률 ${progress.progress_percent}% 기준으로 큰 이탈이 없습니다. 다음 달에도 동일한 정기 적립 루틴을 이어가세요.`,
    });
  }

  const watchouts: string[] = [];
  if ((goal.purpose === "housing" || goal.purpose === "emergency" || goal.purpose === "family") && hasPensionAccount) {
    watchouts.push(
      `포함 계좌에 연금 계좌가 들어 있습니다. ${goal.purpose_label}으로 만 55세 이전 인출 시 세금 패널티가 발생할 수 있으므로 포함 여부를 다시 확인해 보세요.`,
    );
  }
  if (goal.purpose === "housing" && hasIsaAccount && goal.months_left < 36) {
    watchouts.push(
      "ISA 계좌는 3년 의무가입기간을 채워야 비과세 혜택을 온전히 받을 수 있으므로 목표월과 만기일을 함께 점검하세요.",
    );
  }
  if (coach_history.comparison?.status === "accounts_changed" && watchouts.length < 2) {
    watchouts.push("목표 계좌 구성이 변경되어 직전 실행월의 순이체 증감 비교는 보류된 상태입니다.");
  }
  if (watchouts.length === 0 && progress.forecast === "non_positive_pace") {
    watchouts.push("최근 3개월 반복 순적립액이 0원 이하로 집계되었습니다. 일시적 출금인지 지속적 적립 감소인지 확인하세요.");
  }

  return {
    headline,
    pace_status: paceStatus,
    summary: summaryParts.join(" "),
    action_items: actionItems.slice(0, 3),
    watchouts: watchouts.slice(0, 2),
    disclaimer: SAVINGS_COACH_ADVICE_DISCLAIMER,
  };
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

async function callGeminiSavingsCoachAdvice(
  payload: SanitizedSavingsCoachPayload,
  options: {
    model: string;
    apiKey?: string;
    timeoutMs?: number;
    guardContext?: SanitizeGuardContext;
    generateImpl?: GeminiGenerateFn;
  },
): Promise<SavingsCoachAdvice> {
  assertSanitizedPayload(payload, options.guardContext);

  const apiKey = (options.apiKey ?? process.env.GEMINI_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new GeminiClientError("missing_key", "GEMINI_API_KEY 환경변수가 설정되지 않았습니다.", {
      model: options.model,
    });
  }

  const generateImpl = options.generateImpl ?? defaultGeminiGenerate;
  const temperature = Math.min(DEFAULT_GEMINI_TEMPERATURE, 0.2);
  const timeoutMs = options.timeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
  const responseJsonSchema = buildGeminiResponseJsonSchema(SavingsCoachAdviceSchema);
  const userPrompt = buildSavingsCoachUserPrompt(payload);

  let rawText: string;
  try {
    rawText = await generateImpl({
      apiKey,
      model: options.model,
      systemInstruction: SAVINGS_COACH_SYSTEM_PROMPT,
      userPrompt,
      responseJsonSchema,
      temperature,
      timeoutMs,
    });
  } catch (error) {
    if (error instanceof SanitizeViolationError) {
      throw error;
    }
    throw classifyGeminiError(error, options.model, apiKey);
  }

  if (!rawText.trim()) {
    throw new GeminiClientError("invalid_output", `Gemini(${options.model}) 응답이 비어 있습니다.`, {
      model: options.model,
    });
  }

  try {
    return parseSavingsCoachAdviceJson(rawText);
  } catch (error) {
    const detail = error instanceof Error ? redactApiKey(error.message, apiKey) : "스키마 검증 실패";
    throw new GeminiClientError(
      "invalid_output",
      `Gemini(${options.model}) 응답 스키마 검증 실패: ${detail}`,
      { model: options.model },
    );
  }
}

async function callOllamaSavingsCoachAdvice(
  payload: SanitizedSavingsCoachPayload,
  options: {
    baseUrl?: string;
    model?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<{ advice: SavingsCoachAdvice; model: string }> {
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
      options: { temperature: 0.2 },
      messages: [
        { role: "system", content: SAVINGS_COACH_SYSTEM_PROMPT },
        { role: "user", content: buildSavingsCoachUserPrompt(payload) },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`Ollama 응답 오류: HTTP ${response.status}`);
  }

  const data = (await response.json()) as { message?: { content?: unknown } };
  const content = typeof data.message?.content === "string" ? data.message.content : "";
  if (!content.trim()) {
    throw new Error("Ollama 응답이 비어 있습니다.");
  }

  return { advice: parseSavingsCoachAdviceJson(content), model };
}

/**
 * 비식별 목표 코치 페이로드로부터 다단계 폴백 + 해시 캐시 기반으로 AI 조언을 생성한다.
 */
export async function generateSavingsCoachAdvice(
  payload: SanitizedSavingsCoachPayload,
  options: GenerateSavingsCoachAdviceOptions = {},
): Promise<GenerateSavingsCoachAdviceResult> {
  // 1. 최우선 비식별 보안 가드 (위반 시 캐시·폴백 없이 즉시 차단)
  assertSanitizedPayload(payload, options.guardContext);

  const providerMode = resolveAiProviderMode(options.provider);
  const periodKey = payload.period_key;
  const inputHash = computePayloadHash(payload);
  const useCache = options.useCache !== false;

  // 2. 입력 해시 기반 캐시 조회
  if (useCache && !options.force) {
    const cachedEntry = readCachedSavingsCoachAdvice({
      periodKey,
      expectedInputHash: inputHash,
      cacheDir: options.cacheDir,
    });
    if (cachedEntry) {
      return {
        advice: cachedEntry.advice,
        source: cachedEntry.source,
        model: cachedEntry.model,
        attempted_models: cachedEntry.attempted_models,
        cached: true,
        input_hash: cachedEntry.input_hash,
        period_key: cachedEntry.period_key,
        created_at: cachedEntry.created_at,
      };
    }
  }

  const attemptedModels: string[] = [];
  const createdAt = (options.now ?? new Date()).toISOString();

  // 3. Gemini 6모델 체인 (provider="auto" | "gemini")
  if (providerMode === "auto" || providerMode === "gemini") {
    const models = options.geminiModels ?? parseGeminiModelsFromEnv();
    for (const model of models) {
      attemptedModels.push(`gemini:${model}`);
      try {
        const advice = await callGeminiSavingsCoachAdvice(payload, {
          model,
          apiKey: options.geminiApiKey,
          timeoutMs: options.geminiTimeoutMs,
          guardContext: options.guardContext,
          generateImpl: options.geminiGenerateImpl,
        });
        if (useCache) {
          writeCachedSavingsCoachAdvice(
            {
              schema_version: "1.0",
              period_key: periodKey,
              input_hash: inputHash,
              source: "gemini",
              model,
              attempted_models: attemptedModels,
              created_at: createdAt,
              advice,
            },
            options.cacheDir,
          );
        }
        return {
          advice,
          source: "gemini",
          model,
          attempted_models: attemptedModels,
          cached: false,
          input_hash: inputHash,
          period_key: periodKey,
          created_at: createdAt,
        };
      } catch (error) {
        if (error instanceof SanitizeViolationError) {
          throw error;
        }
        // 단락 규칙: API 키 미설정 또는 인증 오류(401/403)는 나머지 Gemini 모델 생략
        if (
          error instanceof GeminiClientError &&
          (error.kind === "missing_key" || error.kind === "auth")
        ) {
          break;
        }
      }
    }
  }

  // 4. 로컬 Ollama (루프백 강제) 폴백
  if (providerMode === "auto" || providerMode === "gemini" || providerMode === "ollama") {
    const ollamaModel = (
      options.ollamaModel ??
      process.env.OLLAMA_MODEL ??
      DEFAULT_OLLAMA_MODEL
    ).trim();
    attemptedModels.push(`ollama:${ollamaModel}`);
    try {
      const { advice, model } = await callOllamaSavingsCoachAdvice(payload, {
        baseUrl: options.ollamaBaseUrl,
        model: ollamaModel,
        timeoutMs: options.ollamaTimeoutMs,
        fetchImpl: options.ollamaFetchImpl,
      });
      if (useCache) {
        writeCachedSavingsCoachAdvice(
          {
            schema_version: "1.0",
            period_key: periodKey,
            input_hash: inputHash,
            source: "ollama",
            model,
            attempted_models: attemptedModels,
            created_at: createdAt,
            advice,
          },
          options.cacheDir,
        );
      }
      return {
        advice,
        source: "ollama",
        model,
        attempted_models: attemptedModels,
        cached: false,
        input_hash: inputHash,
        period_key: periodKey,
        created_at: createdAt,
      };
    } catch {
      // Ollama 실패 시 결정적 템플릿 폴백으로 진행
    }
  }

  // 5. 결정적 템플릿 폴백
  attemptedModels.push("template:deterministic");
  const advice = buildTemplateSavingsCoachAdvice(payload);
  if (useCache && options.cacheTemplateFallback === true) {
    writeCachedSavingsCoachAdvice(
      {
        schema_version: "1.0",
        period_key: periodKey,
        input_hash: inputHash,
        source: "template",
        model: "deterministic-template",
        attempted_models: attemptedModels,
        created_at: createdAt,
        advice,
      },
      options.cacheDir,
    );
  }
  return {
    advice,
    source: "template",
    model: "deterministic-template",
    attempted_models: attemptedModels,
    cached: false,
    input_hash: inputHash,
    period_key: periodKey,
    created_at: createdAt,
  };
}
