/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SavingsCoachAdviceSection } from "@/components/dashboard/SavingsCoachAdviceSection";
import type { DashboardQuery } from "@/components/dashboard/useDashboardQuery";
import { api } from "@/lib/api/client";
import type { SavingsCoachAdviceResponse, SavingsGoalResponse } from "@/types/api";

function makeGoalQuery(
  overrides?: Partial<NonNullable<SavingsGoalResponse["goal"]>>,
): DashboardQuery<SavingsGoalResponse> {
  return {
    status: "success",
    reload: vi.fn(async () => {}),
    data: {
      as_of_date: "2027-01-02",
      goal: {
        target_amount: "100000000",
        target_month: "2029-12",
        account_ids: [1],
        purpose: "housing",
        ...overrides,
      },
      accounts: [{ id: 1, name: "목표 계좌", type_name: "입출금" }],
      unavailable_account_ids: [],
      progress: {
        current_amount: "30000000",
        remaining_amount: "70000000",
        progress_percent: 30,
        required_monthly_amount: "2000000",
        monthly_pace: "1500000",
        estimated_month: "2030-11",
        forecast: "estimated",
      },
    },
  };
}

function makeAdviceResponse(
  headline: string,
  overrides?: Partial<SavingsCoachAdviceResponse>,
): SavingsCoachAdviceResponse {
  return {
    cached: false,
    period_key: "2027-01",
    source: "template",
    model: "deterministic-template",
    attempted_models: ["template:deterministic"],
    input_hash: "hash-1",
    created_at: "2027-01-02T05:00:00.000Z",
    advice: {
      headline,
      pace_status: "behind",
      summary: "테스트 요약 문장입니다.",
      action_items: [
        {
          priority: 1,
          title: "월 적립액 보완",
          detail: "자동이체 금액을 점검하세요.",
        },
      ],
      watchouts: [],
      disclaimer: "참고용 조언입니다.",
    },
    ...overrides,
  };
}

function makeEmptyAdviceQuery(): DashboardQuery<SavingsCoachAdviceResponse> {
  return {
    status: "success",
    reload: vi.fn(async () => {}),
    data: {
      cached: false,
      period_key: "2027-01",
      source: null,
      model: null,
      attempted_models: [],
      input_hash: null,
      created_at: null,
      advice: null,
    },
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("SavingsCoachAdviceSection", () => {
  it("조언 생성 후 adviceQuery가 새로고침되면 이전 generated 결과를 버리고 최신 조회 결과를 표시한다", async () => {
    const generateSpy = vi
      .spyOn(api, "generateSavingsCoachAdvice")
      .mockResolvedValue(makeAdviceResponse("방금 생성한 AI 조언"));

    const goalQuery = makeGoalQuery();
    const initialAdviceQuery = makeEmptyAdviceQuery();

    const { rerender } = render(
      React.createElement(SavingsCoachAdviceSection, {
        goalQuery,
        adviceQuery: initialAdviceQuery,
      }),
    );

    expect(screen.getByText(/아직 이번 달 생성된 AI 조언이 없습니다/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "AI 조언 받기" }));
    await waitFor(() => {
      expect(screen.getByText("방금 생성한 AI 조언")).toBeTruthy();
    });
    expect(generateSpy).toHaveBeenCalledWith({ force: false });

    // 새로고침 후 새 캐시 응답이 도착한 상황 시뮬레이션
    const refreshedAdviceQuery: DashboardQuery<SavingsCoachAdviceResponse> = {
      status: "success",
      reload: vi.fn(async () => {}),
      data: makeAdviceResponse("새로고침으로 받은 최신 캐시 조언", {
        cached: true,
        source: "gemini",
        model: "gemini-test",
      }),
    };
    rerender(
      React.createElement(SavingsCoachAdviceSection, {
        goalQuery,
        adviceQuery: refreshedAdviceQuery,
      }),
    );

    expect(screen.queryByText("방금 생성한 AI 조언")).toBeNull();
    expect(screen.getByText("새로고침으로 받은 최신 캐시 조언")).toBeTruthy();
    expect(screen.getByText("Gemini (gemini-test)")).toBeTruthy();
  });

  it("조언 생성 후 목표 설정(purpose)이 변경되면 stale generated 결과를 숨기고 기본 조회 상태로 돌아간다", async () => {
    vi.spyOn(api, "generateSavingsCoachAdvice").mockResolvedValue(
      makeAdviceResponse("주택 자금 기준 이전 조언"),
    );

    const adviceQuery = makeEmptyAdviceQuery();
    const { rerender } = render(
      React.createElement(SavingsCoachAdviceSection, {
        goalQuery: makeGoalQuery({ purpose: "housing" }),
        adviceQuery,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "AI 조언 받기" }));
    await waitFor(() => {
      expect(screen.getByText("주택 자금 기준 이전 조언")).toBeTruthy();
    });

    // 목표 목적이 retirement로 변경됨
    rerender(
      React.createElement(SavingsCoachAdviceSection, {
        goalQuery: makeGoalQuery({ purpose: "retirement" }),
        adviceQuery,
      }),
    );

    expect(screen.queryByText("주택 자금 기준 이전 조언")).toBeNull();
    expect(screen.getByText(/아직 이번 달 생성된 AI 조언이 없습니다/)).toBeTruthy();
  });

  it("생성 요청이 실패하면 오류 알림을 표시한다", async () => {
    vi.spyOn(api, "generateSavingsCoachAdvice").mockRejectedValue(
      new Error("조언 서버 오류"),
    );

    render(
      React.createElement(SavingsCoachAdviceSection, {
        goalQuery: makeGoalQuery(),
        adviceQuery: makeEmptyAdviceQuery(),
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "AI 조언 받기" }));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("조언 서버 오류");
    });
  });
});
