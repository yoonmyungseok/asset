import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildTemplateSavingsCoachAdvice,
  generateSavingsCoachAdvice,
  readCachedSavingsCoachAdvice,
  SavingsCoachAdviceSchema,
  type SanitizedSavingsCoachPayload,
} from "@/lib/ai/savings-coach-advice";
import { SanitizeViolationError } from "@/lib/ai/sanitize";
import type { SavingsGoalForecast } from "@/types/api";

function makeSamplePayload(
  overrides: Partial<SanitizedSavingsCoachPayload> = {},
): SanitizedSavingsCoachPayload {
  return {
    schema_version: "1.0",
    as_of_date: "2027-02-10",
    period_key: "2027-02",
    goal: {
      target_amount: "100000000",
      target_month: "2029-12",
      months_left: 34,
      purpose: "housing",
      purpose_label: "주택 자금",
      included_account_count: 2,
      included_account_types: { checking: 1, isa: 1 },
    },
    progress: {
      current_amount: "45000000",
      remaining_amount: "55000000",
      progress_percent: 45,
      required_monthly_amount: "1617648",
      monthly_pace_amount: "1200000",
      estimated_month: "2030-12",
      forecast: "estimated",
      is_behind_target: true,
    },
    baseline_cashflow: {
      month: "2027-01",
      income_amount: "4200000",
      net_expense_amount: "2600000",
      is_deficit: false,
      surplus_amount: "1600000",
      deficit_amount: "0",
      budget_overruns: [
        { category: "식비", budget: "400000", spent: "550000", overrun: "150000" },
      ],
    },
    coach_history: {
      active_proposal_month: "2027-03",
      active_proposal_categories: ["식비"],
      comparison: null,
    },
    ...overrides,
  };
}

function makeValidAdviceJson(headline = "주택 자금 목표 달성을 위해 월 적립액 보완이 필요합니다.") {
  return JSON.stringify({
    headline,
    pace_status: "behind",
    summary: "현재 달성률 45%이며 최근 순적립 속도 월 1,200,000원은 필요 월 적립액 1,617,648원보다 부족합니다.",
    action_items: [
      {
        priority: 1,
        title: "식비 지출 예산 이내 관리",
        detail: "직전 월 초과액 150,000원을 줄여 목표 계좌 적립에 보태세요.",
        expected_monthly_effect: "월 최대 150,000원",
      },
    ],
    watchouts: ["ISA 3년 의무가입기간과 목표월을 함께 점검하세요."],
    disclaimer: "입력된 목표·예산·이체 집계 수치 기반의 참고용 조언이며 투자 자문이나 금융상품 권유가 아닙니다.",
  });
}

describe("savings-coach-advice 단위 테스트", () => {
  let cacheDir: string;

  beforeEach(() => {
    cacheDir = mkdtempSync(path.join(tmpdir(), "savings-coach-advice-test-"));
  });

  afterEach(() => {
    rmSync(cacheDir, { recursive: true, force: true });
  });

  it("3중 비식별 가드 위반(계좌명·금융사명·실명) 시 외부 호출 없이 즉시 차단한다", async () => {
    const geminiGenerateImpl = vi.fn();
    const payloadWithLeak = makeSamplePayload({
      baseline_cashflow: {
        ...makeSamplePayload().baseline_cashflow,
        budget_overruns: [
          { category: "신한은행 급여통장", budget: "100000", spent: "200000", overrun: "100000" },
        ],
      },
    });

    await expect(
      generateSavingsCoachAdvice(payloadWithLeak, {
        provider: "gemini",
        geminiApiKey: "fake-key",
        geminiGenerateImpl,
        cacheDir,
        guardContext: { dbInstitutions: ["신한은행"], dbAccountNames: ["급여통장"] },
      }),
    ).rejects.toBeInstanceOf(SanitizeViolationError);

    expect(geminiGenerateImpl).not.toHaveBeenCalled();
  });

  it("10억 원 이상(10자리+) 금액 문자열은 계좌번호 오탐 없이 통과한다", async () => {
    const bigPayload = makeSamplePayload({
      goal: {
        ...makeSamplePayload().goal,
        target_amount: "1200000000",
      },
      progress: {
        ...makeSamplePayload().progress,
        current_amount: "1000000000",
        remaining_amount: "200000000",
      },
    });

    const result = await generateSavingsCoachAdvice(bigPayload, {
      provider: "template",
      cacheDir,
    });

    expect(result.source).toBe("template");
    expect(result.advice.headline).toContain("주택 자금");
  });

  it("Gemini 429 시 다음 모델로 폴백하고, 성공 결과를 SHA-256 해시 캐시에 저장한다", async () => {
    const geminiGenerateImpl = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("429 Too Many Requests"), { status: 429 }))
      .mockResolvedValueOnce(makeValidAdviceJson("두 번째 모델에서 생성된 조언"));

    const payload = makeSamplePayload();
    const first = await generateSavingsCoachAdvice(payload, {
      provider: "auto",
      geminiApiKey: "AIzaFakeKeyForUnitTest1234567890",
      geminiModels: ["model-a", "model-b"],
      geminiGenerateImpl,
      cacheDir,
      now: new Date("2027-02-10T01:00:00Z"),
    });

    expect(first.source).toBe("gemini");
    expect(first.model).toBe("model-b");
    expect(first.cached).toBe(false);
    expect(first.attempted_models).toEqual(["gemini:model-a", "gemini:model-b"]);
    expect(geminiGenerateImpl).toHaveBeenCalledTimes(2);

    // 동일 입력 재호출 → 캐시 적중 (외부 호출 0회 추가)
    const second = await generateSavingsCoachAdvice(payload, {
      provider: "auto",
      geminiApiKey: "AIzaFakeKeyForUnitTest1234567890",
      geminiModels: ["model-a", "model-b"],
      geminiGenerateImpl,
      cacheDir,
    });
    expect(second.cached).toBe(true);
    expect(second.advice.headline).toBe("두 번째 모델에서 생성된 조언");
    expect(geminiGenerateImpl).toHaveBeenCalledTimes(2);

    // force: true → 캐시 우회 재호출
    geminiGenerateImpl.mockResolvedValueOnce(makeValidAdviceJson("강제 재생성 조언"));
    const forced = await generateSavingsCoachAdvice(payload, {
      provider: "auto",
      geminiApiKey: "AIzaFakeKeyForUnitTest1234567890",
      geminiModels: ["model-b"],
      geminiGenerateImpl,
      cacheDir,
      force: true,
    });
    expect(forced.cached).toBe(false);
    expect(forced.advice.headline).toBe("강제 재생성 조언");
  });

  it("Gemini 401 인증 오류 시 나머지 Gemini 모델을 단락하고 Ollama로 폴백하며, Ollama도 실패하면 템플릿으로 폴백한다", async () => {
    const geminiGenerateImpl = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("401 Unauthorized"), { status: 401 }));
    const ollamaFetchImpl = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));

    const result = await generateSavingsCoachAdvice(makeSamplePayload(), {
      provider: "auto",
      geminiApiKey: "AIzaInvalidKeyForUnitTest1234567890",
      geminiModels: ["model-1", "model-2", "model-3"],
      geminiGenerateImpl,
      ollamaFetchImpl,
      ollamaModel: "qwen3.5:9b",
      cacheDir,
    });

    expect(geminiGenerateImpl).toHaveBeenCalledTimes(1);
    expect(ollamaFetchImpl).toHaveBeenCalledTimes(1);
    expect(result.source).toBe("template");
    expect(result.attempted_models).toEqual([
      "gemini:model-1",
      "ollama:qwen3.5:9b",
      "template:deterministic",
    ]);
    // 템플릿 폴백은 기본 캐시 미저장
    expect(readCachedSavingsCoachAdvice({ periodKey: "2027-02", cacheDir })).toBeNull();
  });

  it("모든 forecast 분기에서 결정적 템플릿이 스키마를 충족하고 주택 자금+연금 계좌 포함 시 주의사항을 표시한다", () => {
    const forecasts: SavingsGoalForecast[] = [
      "estimated",
      "reached",
      "insufficient_history",
      "non_positive_pace",
      "out_of_range",
    ];

    for (const forecast of forecasts) {
      const payload = makeSamplePayload({
        goal: {
          ...makeSamplePayload().goal,
          purpose: "housing",
          purpose_label: "주택 자금",
          included_account_types: { checking: 1, irp: 1 },
        },
        progress: {
          ...makeSamplePayload().progress,
          forecast,
          estimated_month: forecast === "estimated" ? "2029-10" : null,
          monthly_pace_amount: forecast === "insufficient_history" ? null : forecast === "non_positive_pace" ? "-100000" : "1500000",
        },
      });
      const advice = buildTemplateSavingsCoachAdvice(payload);
      expect(() => SavingsCoachAdviceSchema.parse(advice)).not.toThrow();
      expect(advice.watchouts.some((item) => item.includes("연금 계좌"))).toBe(true);
    }
  });
});
