/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it } from "vitest";

import SurplusRecommendationCard from "@/components/ledger/SurplusRecommendationCard";
import type { LedgerSummarySurplusAllocation } from "@/types/api";

function buildAllocation(
  overrides?: Partial<LedgerSummarySurplusAllocation>,
): LedgerSummarySurplusAllocation {
  return {
    surplus: "2000000",
    emergency_target_months: 6,
    high_interest_rate_threshold: "7",
    emergency_fund: "18000000",
    avg_monthly_expense: "3000000",
    emergency: {
      target: "18000000",
      shortfall: "0",
      allocated: "0",
      skipped_reason: "NO_SHORTFALL",
    },
    debts: {
      allocated: "300000",
      items: [
        {
          key: "고금리 대출",
          balance: "300000",
          annual_rate_percent: "12",
          allocated: "300000",
          skipped_reason: null,
          is_card_balance: false,
        },
        {
          key: "금리 미입력 대출",
          balance: "500000",
          annual_rate_percent: null,
          allocated: "0",
          skipped_reason: "NO_RATE",
          is_card_balance: false,
        },
        {
          key: "신용카드 결제액",
          balance: "500000",
          annual_rate_percent: null,
          allocated: "0",
          skipped_reason: "CARD_BALANCE",
          is_card_balance: true,
        },
      ],
    },
    pension: {
      remaining: "6000000",
      allocated: "1700000",
      skipped_reason: null,
    },
    isa: {
      remaining: "20000000",
      allocated: "0",
      skipped_reason: "NO_SURPLUS_LEFT",
    },
    general: {
      allocated: "0",
    },
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
});

describe("SurplusRecommendationCard", () => {
  it("금리 미입력 문구를 한 번만 표시한다", () => {
    render(
      React.createElement(SurplusRecommendationCard, {
        allocation: buildAllocation(),
        year: 2027,
      }),
    );

    // 인라인 '금리 미입력' 1회만 노출되고 배지로 중복되지 않는다
    expect(screen.getAllByText("금리 미입력")).toHaveLength(1);
  });

  it("일반 카드대금을 금리 부채와 분리해 표시한다", () => {
    render(
      React.createElement(SurplusRecommendationCard, {
        allocation: buildAllocation(),
        year: 2027,
      }),
    );

    expect(screen.getByText(/일반 카드대금 \(금리 대상 아님/)).toBeTruthy();
    expect(screen.getByText("신용카드 결제액")).toBeTruthy();
    expect(screen.getByText("결제 예정")).toBeTruthy();
    // 카드대금은 고금리 목록에 금리 문구와 함께 섞이지 않는다
    expect(screen.getByText("고금리 대출")).toBeTruthy();
  });
});
