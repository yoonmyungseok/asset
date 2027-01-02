/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SavingsGoalCard } from "@/components/dashboard/SavingsGoalCard";
import type { DashboardQuery } from "@/components/dashboard/useDashboardQuery";
import type { SavingsCoachResponse, SavingsGoalResponse } from "@/types/api";

function makeGoalQuery(): DashboardQuery<SavingsGoalResponse> {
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

function makeCoachQuery(): DashboardQuery<SavingsCoachResponse> {
  return {
    status: "success",
    reload: vi.fn(async () => {}),
    data: {
      proposal: null,
      current_proposal: null,
      comparison: null,
    },
  };
}

afterEach(() => {
  cleanup();
});

describe("SavingsGoalCard", () => {
  it("목표 목적 select에는 appearance-none을 적용하지 않고 6개 선택지를 제공한다", () => {
    render(
      React.createElement(SavingsGoalCard, {
        query: makeGoalQuery(),
        coach: makeCoachQuery(),
      }),
    );

    // 헤더에 현재 목적 배지 표시
    expect(screen.getByText("주택 자금")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "목표 수정" }));

    const select = screen.getByLabelText("목표 목적 (선택)") as HTMLSelectElement;
    expect(select.className).not.toContain("appearance-none");

    const labels = Array.from(select.options).map((option) => option.text);
    expect(labels).toEqual([
      "선택 안 함",
      "주택 자금",
      "노후·은퇴 자금",
      "비상금",
      "결혼·자녀 자금",
      "일반 자산 증식",
    ]);

    const amountInput = screen.getByLabelText("목표 금액 (원)");
    expect(amountInput.className).toContain("appearance-none");
  });

  it("포함 계좌가 3개 이상이면 모바일 요약 문구와 접기·펼치기 토글을 제공하고 가계부 분석 링크는 min-h-11을 가진다", () => {
    const accounts = [
      { id: 1, name: "계좌1", type_name: "입출금" },
      { id: 2, name: "계좌2", type_name: "입출금" },
      { id: 3, name: "계좌3", type_name: "입출금" },
      { id: 4, name: "계좌4", type_name: "입출금" },
    ];
    const query = makeGoalQuery();
    query.data = {
      ...query.data!,
      accounts,
      goal: { ...query.data!.goal!, account_ids: [1, 2, 3, 4] },
    };
    const coach = makeCoachQuery();
    coach.data = {
      proposal: {
        action_month: "2027-02",
        baseline_month: "2027-01",
        baseline_amount: "1000000",
        actions: [{ category: "식비", spent: "500000", budget: "400000", overrun: "100000" }],
      },
      current_proposal: null,
      comparison: null,
    };

    render(React.createElement(SavingsGoalCard, { query, coach }));

    expect(screen.getByText("계좌1, 계좌2 외 2개")).toBeTruthy();

    const expandButton = screen.getByRole("button", { name: "포함 계좌 4개 전체 보기" });
    expect(expandButton.getAttribute("aria-expanded")).toBe("false");
    expect(expandButton.className).toContain("min-h-11");

    fireEvent.click(expandButton);
    const collapseButton = screen.getByRole("button", { name: "계좌 목록 접기" });
    expect(collapseButton.getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByText("계좌1, 계좌2 외 2개")).toBeNull();
    expect(screen.getByText("계좌1, 계좌2, 계좌3, 계좌4")).toBeTruthy();

    const analysisLink = screen.getByRole("link", { name: "가계부 분석 보기" });
    expect(analysisLink.className).toContain("min-h-11");
  });
});
