/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiBriefingCard } from "@/components/dashboard/AiBriefingCard";
import { AI_REPORT_DISCLAIMER } from "@/lib/ai/schema";
import { api } from "@/lib/api/client";
import type { AiBriefingResponse } from "@/types/api";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function buildBriefing(overrides?: Partial<AiBriefingResponse>): AiBriefingResponse {
  return {
    cached: true,
    report_type: "monthly",
    period_key: "2027-01",
    source: "gemini",
    model: "gemini-3.8-flash",
    attempted_models: ["gemini:gemini-3.8-flash"],
    input_hash: "a".repeat(64),
    created_at: "2027-01-20T09:00:00.000Z",
    report: {
      headline: "2027년 1월 순자산이 안정적으로 유지되고 있습니다.",
      health_signals: [
        { domain: "cashflow", status: "good", summary: "실소비 기준 흑자" },
        { domain: "portfolio", status: "action", summary: "밴드 이탈 1건" },
      ],
      cross_insights: ["비상금 여유와 연금 잔여 한도를 함께 고려할 수 있습니다."],
      cashflow_review: "저축률 양호",
      portfolio_review: "리밸런싱 검토 필요",
      tax_strategy: "카드 시작선 이전",
      action_items: [
        {
          priority: 1,
          category: "portfolio",
          title: "다음 납입금 비중 조정",
          rationale: "밴드 이탈 1건 감지",
        },
      ],
      disclaimer: AI_REPORT_DISCLAIMER,
    },
    ...overrides,
  };
}

describe("AiBriefingCard (Phase G4-3)", () => {
  it("renders cached Gemini briefing with source badge, checklist, and disclaimer", () => {
    render(
      React.createElement(AiBriefingCard, {
        query: {
          status: "success",
          data: buildBriefing(),
          reload: vi.fn(),
        },
      }),
    );

    expect(screen.getByText("AI 월간 자산 브리핑")).toBeTruthy();
    expect(screen.getByText("Gemini · gemini-3.8-flash")).toBeTruthy();
    expect(screen.getByText("캐시")).toBeTruthy();
    expect(screen.getByText("2027년 1월 순자산이 안정적으로 유지되고 있습니다.")).toBeTruthy();
    expect(screen.getByText("다음 납입금 비중 조정")).toBeTruthy();
    expect(screen.getByText(`※ ${AI_REPORT_DISCLAIMER}`)).toBeTruthy();
  });

  it("renders empty state when no cache exists and calls POST /ai/briefing on button click", async () => {
    const generated = buildBriefing({ cached: false, source: "ollama", model: "qwen3.5:9b" });
    const spy = vi.spyOn(api, "generateAiBriefing").mockResolvedValue(generated);

    render(
      React.createElement(AiBriefingCard, {
        query: {
          status: "success",
          data: buildBriefing({ cached: false, source: null, model: null, report: null }),
          reload: vi.fn(),
        },
      }),
    );

    const button = screen.getByRole("button", { name: "AI 브리핑 생성" });
    fireEvent.click(button);

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith({ type: "monthly", force: false });
      expect(screen.getByText("로컬 LLM · qwen3.5:9b")).toBeTruthy();
    });
  });

  it("switches report type tabs and loads weekly cache on demand", async () => {
    const weekly = buildBriefing({
      cached: false,
      report_type: "weekly",
      period_key: "2027-01-01",
      source: null,
      model: null,
      report: null,
    });
    const getSpy = vi.spyOn(api, "getAiBriefing").mockResolvedValue(weekly);

    render(
      React.createElement(AiBriefingCard, {
        query: {
          status: "success",
          data: buildBriefing(),
          reload: vi.fn(),
        },
      }),
    );

    for (const label of ["월간", "주간", "포트폴리오", "세금"]) {
      expect(screen.getByRole("tab", { name: label })).toBeTruthy();
    }

    fireEvent.click(screen.getByRole("tab", { name: "주간" }));

    await waitFor(() => {
      expect(getSpy).toHaveBeenCalledWith({ type: "weekly" });
      expect(screen.getByText("AI 주간 자산 브리핑")).toBeTruthy();
    });
  });

  it("generates briefing with the active report type", async () => {
    const weeklyEmpty = buildBriefing({
      cached: false,
      report_type: "weekly",
      period_key: "2027-01-01",
      source: null,
      model: null,
      report: null,
    });
    vi.spyOn(api, "getAiBriefing").mockResolvedValue(weeklyEmpty);
    const generateSpy = vi
      .spyOn(api, "generateAiBriefing")
      .mockResolvedValue(buildBriefing({ report_type: "weekly", period_key: "2027-01-01" }));

    render(
      React.createElement(AiBriefingCard, {
        query: {
          status: "success",
          data: buildBriefing(),
          reload: vi.fn(),
        },
      }),
    );

    fireEvent.click(screen.getByRole("tab", { name: "주간" }));
    await waitFor(() => {
      expect(screen.getByText("AI 주간 자산 브리핑")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "AI 브리핑 생성" }));

    await waitFor(() => {
      expect(generateSpy).toHaveBeenCalledWith({ type: "weekly", force: false });
    });
  });

  it("groups badges below title+button row on mobile and keeps button single-line", () => {
    render(
      React.createElement(AiBriefingCard, {
        query: {
          status: "success",
          data: buildBriefing(),
          reload: vi.fn(),
        },
      }),
    );

    const button = screen.getByRole("button", { name: "새로 분석" });
    expect(button.className).toContain("whitespace-nowrap");
    expect(button.className).toContain("shrink-0");
    expect(button.className).toContain("order-2");
    expect(button.className).toContain("sm:order-3");

    const cacheBadge = screen.getByText("캐시");
    const badgeGroup = cacheBadge.parentElement;
    expect(badgeGroup?.className).toContain("order-3");
    expect(badgeGroup?.className).toContain("w-full");
    expect(badgeGroup?.className).toContain("sm:order-2");
    expect(badgeGroup?.className).toContain("sm:w-auto");
  });
});
