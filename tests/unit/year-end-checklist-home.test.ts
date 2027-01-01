/** @vitest-environment jsdom */
import React from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ checklist: vi.fn() }));

vi.mock("@/lib/api/client", () => ({ api: {
  getDashboardOverview: async () => ({ as_of: "2027-01-01", accounts_summary: [], net_worth: { total_assets: "0", total_liabilities: "0" } }),
  getCashflowTrend: async () => [], getLiabilities: async () => [],
  getTaxCardTracker: async () => ({}), getAccountPerformance: async () => [],
  getYearEndChecklist: mocks.checklist,
  getAiBriefing: async () => ({ cached: false, report_type: "monthly", period_key: "2027-01", source: null, model: null, attempted_models: [], input_hash: null, created_at: null, report: null }),
} }));
vi.mock("@/components/layout/AppLayout", () => ({ PageHeader: () => React.createElement("h1", null, "대시보드") }));
vi.mock("@/components/dashboard/AssetAllocationChart", () => ({ AssetAllocationChart: () => null }));
vi.mock("@/components/dashboard/CashflowCard", () => ({ CashflowCard: () => null, formatAsOf: () => "" }));
vi.mock("@/components/dashboard/InsightCards", () => ({ InsightCards: () => null }));
vi.mock("@/components/dashboard/TaxCardSummary", () => ({ TAX_TRACKER_YEAR: 2027, TaxCardSummary: () => null }));
vi.mock("@/components/dashboard/AiBriefingCard", () => ({ AiBriefingCard: () => null }));
vi.mock("@/components/dashboard/InvestmentSnapshot", () => ({ InvestmentSnapshot: () => null }));
vi.mock("@/components/dashboard/DashboardAlerts", () => ({ DashboardAlerts: () => null }));
vi.mock("@/components/dashboard/NetWorthTrendChart", () => ({ NetWorthTrendChart: () => null }));

import DashboardPage from "@/app/page";

describe("홈 연말 체크리스트 표시", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    mocks.checklist.mockImplementation(async (year: number, month: number) => ({
      year, month, visible: month >= 10,
      pension_limit: "0", pension_contributed: "0", isa_limit: "0", isa_contributed: "0",
      items: month >= 10 ? [{ code: "NO_PENSION_DATA", severity: "info", title: "연금 한도 안내", detail: "확인", remaining: null, action_href: "/investment" }] : [],
    }));
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

  it.each([
    [2026, 12, false], [2027, 1, false], [2027, 9, false],
    [2027, 10, true], [2027, 12, true], [2028, 12, false],
  ])("현재 %i년 %i월의 홈 표시: %s", async (year, month, visible) => {
    vi.setSystemTime(new Date(year, month - 1, 15, 12));
    render(React.createElement(DashboardPage));
    await waitFor(() => expect(mocks.checklist).toHaveBeenCalledWith(2027, month));
    await act(async () => { await mocks.checklist.mock.results[0].value; });
    if (visible) {
      expect(await screen.findByText(/연금 한도 안내/)).toBeTruthy();
    } else {
      await waitFor(() => expect(screen.getByText("대시보드")).toBeTruthy());
      expect(screen.queryByText(/연금 한도 안내/)).toBeNull();
    }
  });
});
