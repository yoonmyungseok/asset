/** @vitest-environment jsdom */
import { render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it } from "vitest";

import DeficitResponseCard from "@/components/ledger/DeficitResponseCard";
import type { LedgerSummaryDeficitResponse } from "@/types/api";

function buildResponse(
  overrides?: Partial<LedgerSummaryDeficitResponse>,
): LedgerSummaryDeficitResponse {
  return {
    is_deficit: true,
    deficit: "200000",
    skipped_reason: null,
    budget_overruns: {
      items: [
        {
          category_key: "식비",
          budget: "100000",
          spent: "200000",
          overrun: "100000",
          usage_rate_percent: "200",
        },
      ],
      skipped_invalid_count: 0,
      skipped_reason: null,
    },
    top_increases: {
      top_n: 3,
      items: [
        {
          category_key: "식비",
          current: "200000",
          avg_3m: "30000",
          delta: "170000",
          change_rate_percent: "566.67",
          is_new: false,
        },
      ],
    },
    fixed_expense: {
      fixed_total: "50000",
      variable_total: "150000",
      gross_expense_total: "200000",
      fixed_ratio_percent: "25",
    },
    subscriptions: {
      items: [
        {
          id: 1,
          name: "테스트구독",
          amount: "11000",
          frequency: "monthly",
          monthly_amount: "11000",
          is_annualized: false,
        },
      ],
      monthly_total: "11000",
      skipped_unsupported_count: 0,
    },
    ...overrides,
  };
}

function renderCard(response: LedgerSummaryDeficitResponse) {
  render(
    React.createElement(DeficitResponseCard, { response, year: 2027, month: 1 }),
  );
}

describe("DeficitResponseCard", () => {
  it("renders deficit sections with evidence values and disclaimer", () => {
    renderCard(buildResponse());

    expect(screen.getByRole("heading", { name: "적자 대응 추천" })).toBeTruthy();
    expect(screen.getByText("적자 대응")).toBeTruthy();
    expect(screen.getAllByText("식비").length).toBeGreaterThan(0);
    expect(screen.getByText("테스트구독")).toBeTruthy();
    expect(
      screen.getByText("※ 규칙 기반 참고용 시뮬레이션이며 투자자문·매매 권유가 아닙니다."),
    ).toBeTruthy();
  });

  it("renders balanced state without overrun list", () => {
    renderCard(
      buildResponse({
        is_deficit: false,
        deficit: "0",
        skipped_reason: "NO_DEFICIT",
        budget_overruns: {
          items: [],
          skipped_invalid_count: 0,
          skipped_reason: "NO_DATA",
        },
      }),
    );

    expect(screen.getByText("균형 · 근거만 표시")).toBeTruthy();
    expect(screen.getByText(/적자가 아니라서 대응 우선순위를 매기지 않습니다/)).toBeTruthy();
  });
});
