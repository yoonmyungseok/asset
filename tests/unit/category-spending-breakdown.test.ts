/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import CategorySpendingBreakdown from "@/components/ledger/CategorySpendingBreakdown";
import type { LedgerSummary } from "@/types/api";

// jsdom 환경에서 recharts ResponsiveContainer 크기 경고를 피하기 위해 단순 래퍼로 대체한다.
vi.mock("recharts", async () => {
  const actual = await vi.importActual<typeof import("recharts")>("recharts");
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) =>
      React.createElement("div", { "data-testid": "responsive-container" }, children),
  };
});

const SAMPLE_CATEGORIES: LedgerSummary["by_category"] = [
  { category_id: 1, category_name: "식비", parent_name: null, amount: "120000", ratio: "60" },
  { category_id: 2, category_name: "교통", parent_name: null, amount: "80000", ratio: "40" },
];

describe("CategorySpendingBreakdown 토글 및 미연결 정산 안내", () => {
  afterEach(() => {
    cleanup();
  });

  it("결제 총액/실소비 토글 클릭 시 onBasisChange를 호출하고 aria-pressed 상태를 표시한다", () => {
    const onBasisChange = vi.fn();
    render(
      React.createElement(CategorySpendingBreakdown, {
        categories: SAMPLE_CATEGORIES,
        totalExpense: "200000",
        basis: "gross",
        onBasisChange,
        unallocatedOffset: "15000",
      }),
    );

    const grossBtn = screen.getByRole("button", { name: "결제 총액" });
    const netBtn = screen.getByRole("button", { name: "실소비" });

    expect(grossBtn.getAttribute("aria-pressed")).toBe("true");
    expect(netBtn.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByText("이번 달 지출")).toBeTruthy();
    // gross 모드에서는 미연결 정산 안내 배너를 표시하지 않는다.
    expect(screen.queryByText(/카테고리 미연결 정산/)).toBeNull();

    fireEvent.click(netBtn);
    expect(onBasisChange).toHaveBeenCalledWith("net");

    fireEvent.click(grossBtn);
    expect(onBasisChange).toHaveBeenCalledWith("gross");
  });

  it("실소비(net) 모드에서 unallocatedOffset이 양수일 때만 안내 배너를 표시한다", () => {
    const { rerender } = render(
      React.createElement(CategorySpendingBreakdown, {
        categories: SAMPLE_CATEGORIES,
        totalExpense: "200000",
        basis: "net",
        onBasisChange: vi.fn(),
        unallocatedOffset: "15000",
      }),
    );

    expect(screen.getByRole("button", { name: "실소비" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("이번 달 실소비 (카테고리)")).toBeTruthy();
    expect(
      screen.getByText(/카테고리 미연결 정산 -15,000원은 개별 카테고리에 배분되지 않고/),
    ).toBeTruthy();

    rerender(
      React.createElement(CategorySpendingBreakdown, {
        categories: SAMPLE_CATEGORIES,
        totalExpense: "200000",
        basis: "net",
        onBasisChange: vi.fn(),
        unallocatedOffset: "0",
      }),
    );

    expect(screen.queryByText(/카테고리 미연결 정산/)).toBeNull();
  });

  it("지출 내역이 없는 빈 상태에서도 토글 버튼을 유지한다", () => {
    const onBasisChange = vi.fn();
    render(
      React.createElement(CategorySpendingBreakdown, {
        categories: [],
        totalExpense: "0",
        basis: "net",
        onBasisChange,
      }),
    );

    expect(screen.getByText("이번 달 지출 내역이 없습니다.")).toBeTruthy();
    const grossBtn = screen.getByRole("button", { name: "결제 총액" });
    fireEvent.click(grossBtn);
    expect(onBasisChange).toHaveBeenCalledWith("gross");
  });
});
