import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  callGeminiStructuredReport,
  DEFAULT_GEMINI_MODELS,
  parseGeminiModelsFromEnv,
  redactApiKey,
  type GeminiGenerateFn,
} from "@/lib/ai/gemini-client";
import {
  buildTemplateAssetReport,
  generateAssetAiReport,
} from "@/lib/ai/provider";
import { SanitizeViolationError } from "@/lib/ai/sanitize";
import { AI_REPORT_DISCLAIMER, AssetAiReportSchema } from "@/lib/ai/schema";
import type { SanitizedAssetReportPayload } from "@/lib/ai/types";

const tempDirs: string[] = [];

function createTempCacheDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "asset-ai-provider-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function buildSamplePayload(
  overrides?: Partial<SanitizedAssetReportPayload>,
): SanitizedAssetReportPayload {
  return {
    schema_version: "1.0",
    report_type: "monthly",
    period: { year: 2027, month: 1, as_of_date: "2027-01-20" },
    overview: {
      total_assets: "100000000",
      total_liabilities: "5000000",
      net_worth: "95000000",
      investment_total: "70000000",
      cash_total: "30000000",
      investment_ratio_percent: "70",
      cash_ratio_percent: "30",
      debt_ratio_percent: "5",
      net_worth_delta_amount: "2000000",
      net_worth_delta_rate: "2.15",
    },
    accounts: [
      {
        alias: "DC_PENSION #1",
        account_type_code: "DC_PENSION",
        category: "investment",
        total_value: "50000000",
        cash_balance: "5000000",
        ratio_percent: "50",
      },
    ],
    cashflow: {
      year: 2027,
      month: 1,
      income: "5000000",
      gross_expense: "2200000",
      net_expense: "2000000",
      net_cashflow: "3000000",
      prev_month_income_change_rate: "0",
      prev_month_expense_change_rate: "-5",
      savings_rate_percent: "60",
      emergency_months: "15",
      is_deficit: false,
      deficit: "0",
      surplus: "3000000",
      fixed_ratio_percent: "35",
      subscription_monthly_total: "25000",
      subscription_count: 2,
      budgets: [],
      top_increases: [],
      surplus_allocation: {
        emergency_allocated: "0",
        debts_allocated: "0",
        card_balance_total: "2583522",
        card_balance_count: 2,
        pension_allocated: "1000000",
        isa_allocated: "1000000",
        general_allocated: "1000000",
      },
      recent_months: [],
    },
    ...overrides,
  };
}

function buildValidReportJson(tag: string): string {
  return JSON.stringify({
    headline: `[${tag}] 2027년 1월 순자산 95,000,000원 요약`,
    health_signals: [{ domain: "cashflow", status: "good", summary: "흑자 3,000,000원" }],
    cross_insights: ["투자 비중 70%, 현금 비중 30%입니다."],
    cashflow_review: "저축률 60%로 양호합니다.",
    portfolio_review: "안정적으로 유지 중입니다.",
    tax_strategy: "연말정산 기준을 점검하세요.",
    action_items: [
      { priority: 1, category: "portfolio", title: "비중 유지", rationale: "현재 균형 상태" },
    ],
    disclaimer: AI_REPORT_DISCLAIMER,
  });
}

describe("gemini-client helpers (Phase G2-4)", () => {
  it("parses default 6-model free-tier fallback chain and supports env override", () => {
    expect(parseGeminiModelsFromEnv(undefined)).toEqual([...DEFAULT_GEMINI_MODELS]);
    expect(DEFAULT_GEMINI_MODELS).toEqual([
      "gemini-helium",
      "gemini-4-hydrogen",
      "gemini-3.8-flash",
      "gemini-3.6-flash",
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
    ]);
    expect(parseGeminiModelsFromEnv("gemini-3.8-flash, gemini-3.1-flash-lite")).toEqual([
      "gemini-3.8-flash",
      "gemini-3.1-flash-lite",
    ]);
  });

  it("redacts API keys from error messages", async () => {
    const fakeKey = "AIzaSyFakeSecretKey1234567890abcd";
    expect(redactApiKey(`Request failed for key=${fakeKey}`, fakeKey)).not.toContain(fakeKey);

    const payload = buildSamplePayload();
    await expect(
      callGeminiStructuredReport(payload, {
        model: "gemini-helium",
        apiKey: fakeKey,
        generateImpl: async () => {
          throw new Error(`401 Unauthorized using ${fakeKey}`);
        },
      }),
    ).rejects.toThrow(/\[REDACTED_API_KEY\]/);
  });

  it("blocks unsanitized payload before calling SDK", async () => {
    const generateSpy = vi.fn<GeminiGenerateFn>(async () => buildValidReportJson("never"));
    const dirtyPayload = buildSamplePayload({
      accounts: [
        {
          alias: "우리은행 급여통장",
          account_type_code: "CHECKING",
          category: "cash",
          total_value: "1000000",
          cash_balance: "1000000",
          ratio_percent: "100",
        },
      ],
    });

    await expect(
      callGeminiStructuredReport(dirtyPayload, {
        model: "gemini-helium",
        apiKey: "test-key",
        generateImpl: generateSpy,
      }),
    ).rejects.toThrow(SanitizeViolationError);
    expect(generateSpy).not.toHaveBeenCalled();
  });
});

describe("generateAssetAiReport — 다단계 폴백·단락·캐시 (Phase G2-5)", () => {
  it("falls back through the 6-model Gemini chain on 429/404/503/invalid_output and records attempts", async () => {
    const cacheDir = createTempCacheDir();
    const payload = buildSamplePayload();
    const calledModels: string[] = [];

    const generateImpl: GeminiGenerateFn = async ({ model }) => {
      calledModels.push(model);
      if (model === "gemini-helium") {
        throw Object.assign(new Error("429 RESOURCE_EXHAUSTED"), { status: 429 });
      }
      if (model === "gemini-4-hydrogen") {
        throw Object.assign(new Error("404 NOT_FOUND"), { status: 404 });
      }
      if (model === "gemini-3.8-flash") {
        throw Object.assign(new Error("503 Service Unavailable"), { status: 503 });
      }
      if (model === "gemini-3.6-flash") {
        return "invalid-non-json";
      }
      return buildValidReportJson(model);
    };

    const result = await generateAssetAiReport(payload, {
      provider: "auto",
      geminiApiKey: "test-key",
      geminiGenerateImpl: generateImpl,
      cacheDir,
    });

    expect(result.source).toBe("gemini");
    expect(result.model).toBe("gemini-3.5-flash-lite");
    expect(result.cached).toBe(false);
    expect(calledModels).toEqual([
      "gemini-helium",
      "gemini-4-hydrogen",
      "gemini-3.8-flash",
      "gemini-3.6-flash",
      "gemini-3.5-flash-lite",
    ]);
    expect(result.attempted_models).toEqual([
      "gemini:gemini-helium",
      "gemini:gemini-4-hydrogen",
      "gemini:gemini-3.8-flash",
      "gemini:gemini-3.6-flash",
      "gemini:gemini-3.5-flash-lite",
    ]);

    // 동일 입력 재호출 시 캐시 적중 (외부 호출 0회)
    const calledBeforeSecond = calledModels.length;
    const second = await generateAssetAiReport(payload, {
      provider: "auto",
      geminiApiKey: "test-key",
      geminiGenerateImpl: generateImpl,
      cacheDir,
    });
    expect(second.cached).toBe(true);
    expect(second.model).toBe("gemini-3.5-flash-lite");
    expect(calledModels.length).toBe(calledBeforeSecond);

    // force=true 시 캐시 무시하고 재호출
    const forced = await generateAssetAiReport(payload, {
      provider: "auto",
      geminiApiKey: "test-key",
      geminiGenerateImpl: generateImpl,
      cacheDir,
      force: true,
    });
    expect(forced.cached).toBe(false);
    expect(calledModels.length).toBeGreaterThan(calledBeforeSecond);
  });

  it("모의 Gemini 실패 시 다음 모델과 로컬·템플릿 폴백 단계를 순서대로 알린다", async () => {
    const stages: string[] = [];
    const attempts: Array<{ current: number; total: number }> = [];
    const models: string[] = [];
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const result = await generateAssetAiReport(buildSamplePayload(), {
        provider: "auto", useCache: false, geminiApiKey: "fake-key",
        geminiModels: ["mock-first", "mock-second"],
        onProgress: (stage, attempt) => { stages.push(stage); if (attempt) attempts.push(attempt); },
        geminiGenerateImpl: async ({ model }) => {
          models.push(model);
          throw Object.assign(new Error("429 simulated sensitive content"), { status: 429 });
        },
        ollamaFetchImpl: vi.fn(async () => { throw new Error("mock local failure"); }) as unknown as typeof fetch,
      });
      expect(models).toEqual(["mock-first", "mock-second"]);
      expect(attempts).toEqual([{ current: 1, total: 2 }, { current: 2, total: 2 }]);
      expect(stages).toEqual(["cache", "gemini", "gemini", "ollama", "template"]);
      expect(result.source).toBe("template");
      expect(log.mock.calls.map(([message]) => message)).toEqual([
        "[ai-briefing] provider=gemini failure=rate_limit",
        "[ai-briefing] provider=gemini failure=rate_limit",
        "[ai-briefing] provider=ollama failure=unavailable_or_invalid",
      ]);
      expect(JSON.stringify(log.mock.calls)).not.toContain("sensitive content");
    } finally { log.mockRestore(); }
  });

  it("short-circuits remaining Gemini models on 401/403 auth error and falls back to local Ollama", async () => {
    const cacheDir = createTempCacheDir();
    const payload = buildSamplePayload();
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    const geminiCalls: string[] = [];
    const ollamaUrls: string[] = [];

    const result = await generateAssetAiReport(payload, {
      provider: "auto",
      geminiApiKey: "bad-key",
      geminiGenerateImpl: async ({ model }) => {
        geminiCalls.push(model);
        throw Object.assign(new Error("401 API_KEY_INVALID secret-private-value"), { status: 401 });
      },
      ollamaFetchImpl: vi.fn(async (url: string | URL | Request) => {
        ollamaUrls.push(String(url));
        return new Response(
          JSON.stringify({ message: { content: buildValidReportJson("ollama") } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as unknown as typeof fetch,
      cacheDir,
    });

    // 첫 모델에서 401 발생 시 나머지 5개 Gemini 모델은 호출하지 않아야 한다.
    expect(geminiCalls).toEqual(["gemini-helium"]);
    expect(ollamaUrls).toHaveLength(1);
    expect(new URL(ollamaUrls[0]).hostname).toBe("127.0.0.1");
    expect(log).toHaveBeenCalledWith("[ai-briefing] provider=gemini failure=auth");
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret-private-value");
    log.mockRestore();
    expect(result.source).toBe("ollama");
    expect(result.model).toBe("qwen3.5:9b");
  });

  it("falls back to deterministic template when all Gemini models and Ollama fail", async () => {
    const cacheDir = createTempCacheDir();
    const payload = buildSamplePayload();

    const result = await generateAssetAiReport(payload, {
      provider: "auto",
      geminiApiKey: "",
      ollamaFetchImpl: vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }) as unknown as typeof fetch,
      cacheDir,
    });

    expect(result.source).toBe("template");
    expect(result.model).toBe("deterministic-template");
    expect(AssetAiReportSchema.safeParse(result.report).success).toBe(true);
    expect(result.report.disclaimer).toBe(AI_REPORT_DISCLAIMER);
  });

  it("makes zero external Gemini calls when provider is ollama", async () => {
    const cacheDir = createTempCacheDir();
    const payload = buildSamplePayload();
    const geminiSpy = vi.fn<GeminiGenerateFn>(async () => buildValidReportJson("never"));

    const result = await generateAssetAiReport(payload, {
      provider: "ollama",
      geminiApiKey: "test-key",
      geminiGenerateImpl: geminiSpy,
      ollamaFetchImpl: vi.fn(async () => {
        return new Response(
          JSON.stringify({ message: { content: buildValidReportJson("local-only") } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as unknown as typeof fetch,
      cacheDir,
    });

    expect(geminiSpy).not.toHaveBeenCalled();
    expect(result.source).toBe("ollama");
  });

  it("never falls back on SanitizeViolationError (Fail-Closed)", async () => {
    const cacheDir = createTempCacheDir();
    const dirtyPayload = buildSamplePayload({
      accounts: [
        {
          alias: "신한은행 통장",
          account_type_code: "CHECKING",
          category: "cash",
          total_value: "100000",
          cash_balance: "100000",
          ratio_percent: "100",
        },
      ],
    });
    const ollamaSpy = vi.fn();

    await expect(
      generateAssetAiReport(dirtyPayload, {
        provider: "auto",
        ollamaFetchImpl: ollamaSpy as unknown as typeof fetch,
        cacheDir,
      }),
    ).rejects.toThrow(SanitizeViolationError);
    expect(ollamaSpy).not.toHaveBeenCalled();
  });

  it("builds valid deterministic template report directly", () => {
    const report = buildTemplateAssetReport(buildSamplePayload());
    expect(AssetAiReportSchema.safeParse(report).success).toBe(true);
  });
});
