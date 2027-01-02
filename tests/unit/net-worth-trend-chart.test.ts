/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { NetWorthTrendChart } from "@/components/dashboard/NetWorthTrendChart";
import { api } from "@/lib/api/client";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("브라우저 시간대와 무관하게 KST 오늘까지 조회하고 전체 선택 시 시작 범위를 해제한다", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-01T15:05:00.000Z"));
  const fetchTrend = vi.spyOn(api, "getNetWorthTrend").mockResolvedValue({ data: [] });
  render(React.createElement(NetWorthTrendChart, {
    overview: {
      net_worth: { total_assets: "3000", total_liabilities: "1000", net_worth: "2000" },
      net_worth_delta: { previous_date: "2027-01-01", change_amount: "500", change_rate: "33.33" },
    },
  }));
  await screen.findByText("표시할 순자산 기록이 없습니다.");
  expect(fetchTrend).toHaveBeenCalledWith("2026-12-03", "2027-01-02", undefined);
  expect(screen.getByText("2027.01.01").getAttribute("datetime")).toBe("2027-01-01");

  fireEvent.click(screen.getByRole("button", { name: "전체" }));
  await screen.findByText("표시할 순자산 기록이 없습니다.");
  expect(fetchTrend).toHaveBeenLastCalledWith(undefined, undefined, "all");
});
