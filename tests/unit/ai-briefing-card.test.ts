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
  it("월간 비교 구간과 근거 수치, 가계부 링크를 표시한다", () => {
    const data = buildBriefing({ monthly_comparison: {
      current_start: "2027-01-01", current_end: "2027-01-20",
      previous_start: "2026-12-01", previous_end: "2026-12-20",
      current_income: "200000", previous_income: "100000",
      current_expense: "80000", previous_expense: "60000",
    } });
    render(React.createElement(AiBriefingCard, { query: { status: "success", data, reload: vi.fn() } }));
    expect(screen.getByText(/2027-01-01 ~ 2027-01-20/)).toBeTruthy();
    expect(screen.getByText(/가계부 집계 월.*생성/)).toBeTruthy();
    expect(screen.getByText("핵심 변화")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "가계부 분석" })).toHaveLength(3);
    expect(screen.getAllByRole("link", { name: "가계부 분석" })[0].getAttribute("href")).toBe("/ledger/analysis?year=2027&month=1");
    expect(screen.getByText(/차이 20,000원/)).toBeTruthy();
  });
  it("키보드로 브리핑 유형을 전환하고 선택한 탭에 초점을 유지한다", async () => {
    vi.spyOn(api, "getAiBriefing").mockResolvedValue(buildBriefing({ report_type: "weekly" }));
    render(React.createElement(AiBriefingCard, {
      query: { status: "success", data: buildBriefing(), reload: vi.fn() },
    }));

    const monthly = screen.getByRole("tab", { name: "월간" });
    monthly.focus();
    fireEvent.keyDown(monthly, { key: "ArrowRight" });
    const weekly = screen.getByRole("tab", { name: "주간", selected: true });
    expect(document.activeElement).toBe(weekly);
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(weekly.id);
    await waitFor(() => expect(api.getAiBriefing).toHaveBeenCalledWith({ type: "weekly" }));
  });

  it.each([
    ["weekly", "주간", "2027-01-01", /주간 기준일 2027-01-01 · 생성/],
    ["portfolio", "포트폴리오", "2027-01", /포트폴리오 기준 월 2027-01 · 생성/],
    ["tax", "세금", "2027-01", /세금 기준 월 2027-01 · 생성/],
  ] as const)("비월간 탭(%s)에도 기준 기간과 생성 시각을 표시한다", async (type, label, periodKey, pattern) => {
    const base = buildBriefing();
    const target = buildBriefing({ report_type: type, period_key: periodKey, report: { ...base.report!, headline: `${label} 결과` } });
    vi.spyOn(api, "getAiBriefing").mockResolvedValue(target);
    render(React.createElement(AiBriefingCard, { query: { status: "success", data: base, reload: vi.fn() } }));
    fireEvent.click(screen.getByRole("tab", { name: label }));
    await screen.findByText(`${label} 결과`);
    expect(screen.getByText(pattern)).toBeTruthy();
    expect(screen.queryByText(/가계부 집계 월/)).toBeNull();
  });

  it("월간 조회 중이나 오류일 때 생성을 막고 조회 재시도를 제공한다", () => {
    const generate = vi.spyOn(api, "generateAiBriefing");
    const reload = vi.fn();
    const { rerender } = render(React.createElement(AiBriefingCard, {
      query: { status: "loading", data: null, reload },
    }));
    const create = screen.getByRole("button", { name: "AI 분석 생성" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.click(create);

    rerender(React.createElement(AiBriefingCard, {
      query: { status: "error", data: null, reload },
    }));
    expect(create.disabled).toBe(true);
    fireEvent.click(create);
    expect(generate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(reload).toHaveBeenCalledOnce();
  });

  it("생성 후 새로고침한 월간 결과가 기존 화면 데이터를 대체한다", async () => {
    const original = buildBriefing();
    const generated = buildBriefing({ report: { ...original.report!, headline: "생성 결과" } });
    const updated = buildBriefing({ report: { ...original.report!, headline: "새 조회 결과" } });
    vi.spyOn(api, "generateAiBriefing").mockResolvedValue(generated);
    const get = vi.spyOn(api, "getAiBriefing").mockResolvedValue(updated);
    const dashboardRefresh = vi.spyOn(api, "refreshDashboard");
    render(React.createElement(AiBriefingCard, { query: { status: "success", data: original, reload: vi.fn() } }));
    fireEvent.click(screen.getByRole("button", { name: "새로 분석" }));
    await screen.findByText("생성 결과");
    fireEvent.click(screen.getByRole("button", { name: /새로고침/ }));
    await screen.findByText("새 조회 결과");
    expect(screen.queryByText("생성 결과")).toBeNull();
    expect(get).toHaveBeenCalledWith({ type: "monthly" });
    expect(dashboardRefresh).not.toHaveBeenCalled();
  });

  it("선택된 주간 브리핑만 새로고침하고 실패하면 기존 결과와 오류를 표시한다", async () => {
    const base = buildBriefing();
    const weekly = buildBriefing({ report_type: "weekly", report: { ...base.report!, headline: "주간 기존 결과" } });
    const get = vi.spyOn(api, "getAiBriefing").mockResolvedValueOnce(weekly).mockRejectedValueOnce(new Error("실패"));
    render(React.createElement(AiBriefingCard, { query: { status: "success", data: base, reload: vi.fn() } }));
    fireEvent.click(screen.getByRole("tab", { name: "주간" }));
    await screen.findByText("주간 기존 결과");
    fireEvent.click(screen.getByRole("button", { name: /새로고침/ }));
    await screen.findByText(/새로고침하지 못했습니다/);
    expect(screen.getByText("주간 기존 결과")).toBeTruthy();
    expect(get).toHaveBeenCalledTimes(2);
    expect(get).toHaveBeenLastCalledWith({ type: "weekly" });
  });

  it("생성과 새로고침이 동시에 실행되지 않는다", async () => {
    const base = buildBriefing();
    let finish: (value: AiBriefingResponse) => void = () => {};
    const pending = new Promise<AiBriefingResponse>((resolve) => { finish = resolve; });
    const generate = vi.spyOn(api, "generateAiBriefing").mockReturnValue(pending);
    const get = vi.spyOn(api, "getAiBriefing");
    render(React.createElement(AiBriefingCard, { query: { status: "success", data: base, reload: vi.fn() } }));
    fireEvent.click(screen.getByRole("button", { name: "새로 분석" }));
    expect(screen.getByRole("status").textContent).toContain("집계 데이터 준비 중");
    const progress = generate.mock.calls[0][1]!;
    const { act } = await import("@testing-library/react");
    act(() => progress("gemini", { current: 1, total: 2 }));
    expect(screen.getByRole("status").textContent).toContain("Gemini 분석 시도 중 (1/2)");
    act(() => progress("gemini", { current: 2, total: 2 }));
    expect(screen.getByRole("status").textContent).toContain("Gemini 분석 시도 중 (2/2)");
    act(() => progress("ollama"));
    expect(screen.getByRole("status").textContent).toContain("로컬 모델 분석 시도 중");
    expect(screen.getByRole("status").textContent).not.toContain("2/2");
    act(() => progress("template"));
    expect(screen.getByRole("status").textContent).toContain("규칙 기반 요약 생성 중");
    const refresh = screen.getByRole("button", { name: /새로고침/ }) as HTMLButtonElement;
    expect(refresh.disabled).toBe(true);
    fireEvent.click(refresh);
    expect(get).not.toHaveBeenCalled();
    expect(generate).toHaveBeenCalledOnce();
    finish(base);
    await waitFor(() => expect(refresh.disabled).toBe(false));
  });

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

    const button = screen.getByRole("button", { name: "AI 분석 생성" });
    fireEvent.click(button);

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith({ type: "monthly", force: false }, expect.any(Function));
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

    fireEvent.click(screen.getByRole("button", { name: "AI 분석 생성" }));

    await waitFor(() => {
      expect(generateSpy).toHaveBeenCalledWith({ type: "weekly", force: false }, expect.any(Function));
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
