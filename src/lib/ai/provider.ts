/**
 * 다단계 AI 분석 폴백 오케스트레이터 (Phase G2-5).
 *
 * 실행 순서 (`provider="auto"` 또는 `"gemini"`):
 *   1. 3중 비식별 보안 가드(Fail-Closed — 위반 시 즉시 차단, 폴백 금지)
 *   2. SHA-256 입력 해시 캐시 조회 (적중 시 API 호출 0회)
 *   3. Gemini 무료 티어 6모델 체인 순차 시도
 *      (`gemini-helium` → `gemini-4-hydrogen` → `gemini-3.8-flash` →
 *       `gemini-3.6-flash` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite`)
 *      - `401`/`403` 인증 오류 또는 API 키 미설정은 즉시 나머지 Gemini 모델을 건너뛰고 로컬 폴백(단락 규칙)
 *      - `429`/`5xx`/`404`/타임아웃/스키마 불일치는 다음 모델로 폴백
 *   4. 로컬 Ollama (`qwen3.5:9b`, 루프백 강제) 폴백
 *   5. 결정적 규칙 기반 템플릿 폴백 (`source: "template"`)
 */
import {
  computePayloadHash,
  readCachedAiReport,
  writeCachedAiReport,
  type AiExecutionSource,
} from "@/lib/ai/cache";
import {
  ASSET_AI_SYSTEM_PROMPT,
  buildAssetAiUserPrompt,
  callGeminiStructuredReport,
  GeminiClientError,
  parseGeminiModelsFromEnv,
  type GeminiGenerateFn,
} from "@/lib/ai/gemini-client";
import {
  assertSanitizedPayload,
  SanitizeViolationError,
  type SanitizeGuardContext,
} from "@/lib/ai/sanitize";
import {
  AI_REPORT_DISCLAIMER,
  parseAssetAiReportJson,
  type AssetAiReport,
} from "@/lib/ai/schema";
import type { SanitizedAssetReportPayload } from "@/lib/ai/types";
import {
  assertLoopbackUrl,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  OLLAMA_KEEP_ALIVE,
  OLLAMA_TIMEOUT_MS,
} from "@/lib/services/ledger-narration";

export type AiProviderMode = "auto" | "gemini" | "ollama" | "template";

export type GenerateAssetAiReportOptions = {
  provider?: AiProviderMode;
  onProgress?: (stage: "cache" | "gemini" | "ollama" | "template", attempt?: { current: number; total: number }) => void;
  geminiModels?: string[];
  geminiApiKey?: string;
  geminiTimeoutMs?: number;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  ollamaTimeoutMs?: number;
  guardContext?: SanitizeGuardContext;
  /** 캐시 사용 여부 (기본 true) */
  useCache?: boolean;
  /** true이면 기존 캐시를 무시하고 강제 재성성 */
  force?: boolean;
  /** 캐시 디렉터리 오버라이드 (테스트용) */
  cacheDir?: string;
  /** 템플릿 폴백 결과도 캐시에 저장할지 여부 (기본 false — 다음 호출 시 AI 복구 허용) */
  cacheTemplateFallback?: boolean;
  /** 테스트용 의존성 주입 */
  geminiGenerateImpl?: GeminiGenerateFn;
  ollamaFetchImpl?: typeof fetch;
  now?: Date;
};

export type GenerateAssetAiReportResult = {
  report: AssetAiReport;
  source: AiExecutionSource;
  model: string;
  attempted_models: string[];
  cached: boolean;
  input_hash: string;
  period_key: string;
  created_at: string;
  monthly_comparison?: SanitizedAssetReportPayload["monthly_comparison"];
};

export function resolveAiProviderMode(
  override?: AiProviderMode,
  envRaw: string | undefined = process.env.AI_PROVIDER,
): AiProviderMode {
  const candidate = (override ?? envRaw ?? "auto").trim().toLowerCase();
  if (
    candidate === "auto" ||
    candidate === "gemini" ||
    candidate === "ollama" ||
    candidate === "template"
  ) {
    return candidate;
  }
  return "auto";
}

export function buildPeriodKey(payload: SanitizedAssetReportPayload): string {
  const ym = `${payload.period.year}-${String(payload.period.month).padStart(2, "0")}`;
  if (payload.report_type === "weekly") {
    return payload.period.as_of_date;
  }
  return ym;
}

/**
 * 모든 LLM(Gemini·Ollama)이 사용 불가할 때 반환하는 결정적 규칙 기반 리포트.
 * 입력된 집계 수치만 사용해 AssetAiReportSchema를 100% 충족한다.
 */
export function buildTemplateAssetReport(payload: SanitizedAssetReportPayload): AssetAiReport {
  const { year, month } = payload.period;
  const { overview, cashflow, portfolio, tax } = payload;

  const headline = `${year}년 ${month}월 순자산 ${overview.net_worth}원 (투자 비중 ${overview.investment_ratio_percent}%, 현금 비중 ${overview.cash_ratio_percent}%)`;

  const healthSignals: AssetAiReport["health_signals"] = [];
  if (cashflow) {
    healthSignals.push({
      domain: "cashflow",
      status: cashflow.is_deficit ? "action" : "good",
      summary: cashflow.is_deficit
        ? `실소비 기준 ${cashflow.deficit}원 적자 상태입니다.`
        : `실소비 기준 ${cashflow.surplus}원 흑자(저축률 ${cashflow.savings_rate_percent ?? "미산출"}%)입니다.`,
    });
  }
  if (portfolio) {
    const needsAction = portfolio.risk_breach_count > 0 || portfolio.out_of_band_count > 0;
    healthSignals.push({
      domain: "portfolio",
      status: needsAction ? "action" : "good",
      summary: `보유 종목 ${portfolio.holdings_count}건, 밴드 이탈 ${portfolio.out_of_band_count}건, 위험자산 70% 초과 ${portfolio.risk_breach_count}건입니다.`,
    });
  }
  if (tax) {
    healthSignals.push({
      domain: "tax",
      status: tax.unmapped_count > 0 ? "watch" : "good",
      summary: `카드 공제 대상 누적 ${tax.total_eligible_spending}원, 미분류 지출 ${tax.unmapped_count}건(${tax.unmapped_total}원)입니다.`,
    });
  }
  if (overview.debt_ratio_percent !== null) {
    healthSignals.push({
      domain: "debt",
      status: Number(overview.debt_ratio_percent) >= 30 ? "watch" : "good",
      summary: `총부채 ${overview.total_liabilities}원(부채비율 ${overview.debt_ratio_percent}%)입니다.`,
    });
  }
  if (healthSignals.length === 0) {
    healthSignals.push({
      domain: "cashflow",
      status: "good",
      summary: `총자산 ${overview.total_assets}원, 순자산 ${overview.net_worth}원 기준 집계 요약입니다.`,
    });
  }

  const crossInsights: string[] = [
    `총자산 ${overview.total_assets}원 중 투자 ${overview.investment_ratio_percent}%, 현금 ${overview.cash_ratio_percent}%로 구성되어 있습니다.`,
  ];
  if (cashflow && cashflow.budgets.some((b) => b.is_overrun)) {
    const first = cashflow.budgets.find((b) => b.is_overrun)!;
    crossInsights.push(
      `예산 초과 항목 중 ${first.category} 카테고리가 예산 대비 ${first.overrun}원 초과했습니다.`,
    );
  }
  if (portfolio && portfolio.out_of_band_count > 0) {
    crossInsights.push(
      `목표 비중 허용 밴드를 이탈한 계좌가 ${portfolio.out_of_band_count}건 있어 다음 납입금 배분 점검이 필요합니다.`,
    );
  }
  if (payload.prev_summary) {
    crossInsights.push(
      `직전 리포트(${payload.prev_summary.period_key}) 기준 권장사항 ${payload.prev_summary.action_items.length}건과 비교해 변화 여부를 점검하세요.`,
    );
  }

  const cashflowReview = cashflow
    ? `${year}년 ${month}월 수입 ${cashflow.income}원, 실소비 ${cashflow.net_expense}원(결제총액 ${cashflow.gross_expense}원), 구독 월 합계 ${cashflow.subscription_monthly_total}원(${cashflow.subscription_count}건)입니다.`
    : "이번 리포트 유형에는 현금흐름 섹션이 포함되지 않았습니다.";

  const portfolioReview = portfolio
    ? `보유 종목 ${portfolio.holdings_count}건, 드리프트 기준 평가액 ${portfolio.drift_total_value}원이며 밴드 이탈 ${portfolio.out_of_band_count}건·70% 초과 ${portfolio.risk_breach_count}건입니다.`
    : "이번 리포트 유형에는 포트폴리오 섹션이 포함되지 않았습니다.";

  const taxStrategy = tax
    ? `${tax.year}년 공제 대상 누적 ${tax.total_eligible_spending}원(단계: ${tax.scenario_phase ?? "미정"}), 미분류 ${tax.unmapped_count}건, 예상 절세액 ${tax.estimated_total_saving ?? "미산출"}원입니다.`
    : "이번 리포트 유형에는 연말정산·절세 섹션이 포함되지 않았습니다.";

  const actionItems: AssetAiReport["action_items"] = [];
  if (cashflow?.is_deficit) {
    actionItems.push({
      priority: 1,
      category: "cashflow",
      title: "적자 원인 카테고리 지출 점검",
      rationale: `실소비 기준 ${cashflow.deficit}원 적자가 발생했습니다.`,
    });
  }
  if (portfolio && portfolio.risk_breach_count > 0) {
    actionItems.push({
      priority: 1,
      category: "portfolio",
      title: "퇴직연금 위험자산 70% 한도 점검",
      rationale: `위험자산 70% 초과 계좌가 ${portfolio.risk_breach_count}건 감지되었습니다.`,
    });
  }
  if (tax && tax.unmapped_count > 0) {
    actionItems.push({
      priority: 2,
      category: "tax",
      title: "연말정산 미분류 지출 태그 정리",
      rationale: `미분류 지출 ${tax.unmapped_count}건(${tax.unmapped_total}원)을 분류하면 공제 추정이 정확해집니다.`,
    });
  }
  if (actionItems.length === 0) {
    actionItems.push({
      priority: 3,
      category: "cashflow",
      title: "월간 예산 및 정기 납입 계획 유지",
      rationale: `현재 순자산 ${overview.net_worth}원 기준 특이 경고 항목이 없습니다.`,
    });
  }

  return {
    headline,
    health_signals: healthSignals,
    cross_insights: crossInsights,
    cashflow_review: cashflowReview,
    portfolio_review: portfolioReview,
    tax_strategy: taxStrategy,
    action_items: actionItems.slice(0, 5),
    disclaimer: AI_REPORT_DISCLAIMER,
  };
}

/** 로컬 Ollama (루프백 강제)로 구조화된 JSON 자산 리포트를 생성한다. */
async function callOllamaStructuredReport(
  payload: SanitizedAssetReportPayload,
  options: {
    baseUrl?: string;
    model?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<{ report: AssetAiReport; model: string }> {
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
        { role: "system", content: ASSET_AI_SYSTEM_PROMPT },
        { role: "user", content: buildAssetAiUserPrompt(payload) },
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

  const report = parseAssetAiReportJson(content);
  return { report, model };
}

/**
 * 비식별 페이로드로부터 다단계 폴백 + 해시 캐시 기반으로 AI 자산 리포트를 생성한다.
 */
export async function generateAssetAiReport(
  payload: SanitizedAssetReportPayload,
  options: GenerateAssetAiReportOptions = {},
): Promise<GenerateAssetAiReportResult> {
  // 1. 최우선 보안 가드 (위반 시 캐시·폴백 없이 즉시 차단)
  assertSanitizedPayload(payload, options.guardContext);

  options.onProgress?.("cache");
  const providerMode = resolveAiProviderMode(options.provider);
  const periodKey = buildPeriodKey(payload);
  const inputHash = computePayloadHash(payload);
  const useCache = options.useCache !== false;

  // 2. 입력 해시 기반 캐시 조회
  if (useCache && !options.force) {
    const cachedEntry = readCachedAiReport({
      reportType: payload.report_type,
      periodKey,
      expectedInputHash: inputHash,
      cacheDir: options.cacheDir,
    });
    if (cachedEntry) {
      return {
        report: cachedEntry.report,
        source: cachedEntry.source,
        model: cachedEntry.model,
        attempted_models: cachedEntry.attempted_models,
        cached: true,
        input_hash: cachedEntry.input_hash,
        period_key: cachedEntry.period_key,
        created_at: cachedEntry.created_at,
        monthly_comparison: cachedEntry.monthly_comparison,
      };
    }
  }

  const attemptedModels: string[] = [];
  const createdAt = (options.now ?? new Date()).toISOString();

  // 3. Gemini 6단계 무료 모델 체인 시도 (provider="auto" | "gemini")
  if (providerMode === "auto" || providerMode === "gemini") {
    const models = options.geminiModels ?? parseGeminiModelsFromEnv();
    for (const [index, model] of models.entries()) {
      options.onProgress?.("gemini", { current: index + 1, total: models.length });
      attemptedModels.push(`gemini:${model}`);
      try {
        const report = await callGeminiStructuredReport(payload, {
          model,
          apiKey: options.geminiApiKey,
          timeoutMs: options.geminiTimeoutMs,
          guardContext: options.guardContext,
          generateImpl: options.geminiGenerateImpl,
        });
        if (useCache) {
          writeCachedAiReport(
            {
              schema_version: "1.0",
              report_type: payload.report_type,
              period_key: periodKey,
              input_hash: inputHash,
              source: "gemini",
              model,
              attempted_models: attemptedModels,
              created_at: createdAt,
              monthly_comparison: payload.monthly_comparison,
              report,
            },
            options.cacheDir,
          );
        }
        return {
          report,
          source: "gemini",
          model,
          attempted_models: attemptedModels,
          cached: false,
          input_hash: inputHash,
          period_key: periodKey,
          created_at: createdAt,
          monthly_comparison: payload.monthly_comparison,
        };
      } catch (error) {
        if (error instanceof SanitizeViolationError) {
          throw error;
        }
        console.warn("[ai-briefing] provider=gemini failure=" + (error instanceof GeminiClientError ? error.kind : "unknown"));
        // 단락 규칙: API 키 미설정 또는 인증 오류(401/403)는 나머지 Gemini 모델을 건너뛴다.
        if (
          error instanceof GeminiClientError &&
          (error.kind === "missing_key" || error.kind === "auth")
        ) {
          break;
        }
        // rate_limit(429) / not_found(404) / transient(5xx·타임아웃) / invalid_output → 다음 모델 폴백
      }
    }
  }

  // 4. 로컬 Ollama (루프백 강제) 폴백 (provider="auto" | "gemini" | "ollama")
  if (providerMode !== "template") {
    options.onProgress?.("ollama");
    const ollamaModel = (
      options.ollamaModel ??
      process.env.OLLAMA_MODEL ??
      DEFAULT_OLLAMA_MODEL
    ).trim();
    attemptedModels.push(`ollama:${ollamaModel}`);
    try {
      const ollamaResult = await callOllamaStructuredReport(payload, {
        baseUrl: options.ollamaBaseUrl,
        model: ollamaModel,
        timeoutMs: options.ollamaTimeoutMs,
        fetchImpl: options.ollamaFetchImpl,
      });
      if (useCache) {
        writeCachedAiReport(
          {
            schema_version: "1.0",
            report_type: payload.report_type,
            period_key: periodKey,
            input_hash: inputHash,
            source: "ollama",
            model: ollamaResult.model,
            attempted_models: attemptedModels,
            created_at: createdAt,
            monthly_comparison: payload.monthly_comparison,
            report: ollamaResult.report,
          },
          options.cacheDir,
        );
      }
      return {
        report: ollamaResult.report,
        source: "ollama",
        model: ollamaResult.model,
        attempted_models: attemptedModels,
        cached: false,
        input_hash: inputHash,
        period_key: periodKey,
        created_at: createdAt,
        monthly_comparison: payload.monthly_comparison,
      };
    } catch (error) {
      const kind = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError") ? "timeout" : "unavailable_or_invalid";
      console.warn("[ai-briefing] provider=ollama failure=" + kind);
      // Ollama 미기동·타임아웃·스키마 오류 시 결정적 템플릿으로 최종 폴백
    }
  }

  // 5. 결정적 규칙 기반 템플릿 폴백
  options.onProgress?.("template");
  attemptedModels.push("template:deterministic");
  const templateReport = buildTemplateAssetReport(payload);
  if (useCache && options.cacheTemplateFallback) {
    writeCachedAiReport(
      {
        schema_version: "1.0",
        report_type: payload.report_type,
        period_key: periodKey,
        input_hash: inputHash,
        source: "template",
        model: "deterministic-template",
        attempted_models: attemptedModels,
        created_at: createdAt,
        monthly_comparison: payload.monthly_comparison,
        report: templateReport,
      },
      options.cacheDir,
    );
  }
  return {
    report: templateReport,
    source: "template",
    model: "deterministic-template",
    attempted_models: attemptedModels,
    cached: false,
    input_hash: inputHash,
    period_key: periodKey,
    created_at: createdAt,
    monthly_comparison: payload.monthly_comparison,
  };
}
