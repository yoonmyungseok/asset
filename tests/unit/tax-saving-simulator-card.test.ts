/** @vitest-environment jsdom */
import { render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import { TaxSavingSimulatorSection } from "@/components/ledger/TaxSavingSimulatorSection";
import type { TaxSavingSimulation } from "@/types/api";

vi.mock("@/lib/api/client", () => ({
  api: {
    getTaxSavingSimulation: vi.fn(async () => buildResponse()),
  },
}));

function buildResponse(): TaxSavingSimulation {
  return {
    year: 2027,
    total_salary: 50_000_000,
    pension_contributed_so_far: "2000000",
    isa_conversion_applied: "0",
    card: {
      expected_deduction: "873528",
      marginal_rate: 0.066,
      marginal_rate_label: "총급여 5,000만원 이하 (간이 6.6%)",
      saving: "57652",
    },
    pension: {
      contribution: "2000000",
      credit_rate: 0.165,
      credit_rate_label: "총급여 5,500만원 이하 (16.5%, 지방소득세 포함)",
      eligible: "2000000",
      base_limit: "9000000",
      isa_bonus_limit: "0",
      total_limit: "9000000",
      credit: "330000",
    },
    total_saving: "387652",
    warnings: [],
    assumptions: ["카드 절세액은 추정치다."],
  };
}

describe("TaxSavingSimulatorSection", () => {
  it("합계 예상 환급액과 세 항목·면책 문구를 표시한다", async () => {
    render(React.createElement(TaxSavingSimulatorSection, { year: 2027 }));

    await waitFor(() => {
      expect(screen.getByText("통합 절세 시뮬레이터 (M5-1)")).toBeTruthy();
    });
    expect(screen.getByText("합계 예상 환급액")).toBeTruthy();
    expect(screen.getByText("카드 소득공제 절세")).toBeTruthy();
    expect(screen.getByText("연금 세액공제 (ISA 전환 포함)")).toBeTruthy();
    expect(screen.getByText("참고용 추정치 · 투자자문 아님")).toBeTruthy();
  });
});
