/** @vitest-environment jsdom */
import { render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it } from "vitest";

import { YearEndChecklistCard } from "@/components/dashboard/YearEndChecklistCard";
import type { YearEndChecklist } from "@/types/api";

function buildQuery(data: YearEndChecklist | null) {
  return {
    data,
    status: data ? ("success" as const) : ("loading" as const),
    reload: () => {},
  };
}

describe("YearEndChecklistCard", () => {
  it("시즌에는 연금·ISA·카드 경고와 참고용 문구를 표시한다", () => {
    const data: YearEndChecklist = {
      year: 2027,
      month: 11,
      visible: true,
      pension_limit: "6000000",
      pension_contributed: "2000000",
      isa_limit: "20000000",
      isa_contributed: "5000000",
      items: [
        {
          code: "PENSION_REMAINING",
          severity: "warning",
          title: "연금 세액공제 한도 잔여",
          detail: "연내 추가 납입 여력. 참고용 추정치다.",
          remaining: "4000000",
          action_href: "/investment",
        },
        {
          code: "ISA_REMAINING",
          severity: "warning",
          title: "ISA 납입 잔여",
          detail: "연내 추가 납입 여력. 참고용 추정치다.",
          remaining: "15000000",
          action_href: "/investment",
        },
        {
          code: "CARD_THRESHOLD",
          severity: "warning",
          title: "카드 25% 시작선 미도달",
          detail: "시작선까지 남았습니다. 참고용 추정치다.",
          remaining: "7500000",
          action_href: "/ledger/tax-card",
        },
      ],
    };
    render(React.createElement(YearEndChecklistCard, { query: buildQuery(data) }));

    expect(screen.getByText(/연금 세액공제 한도 잔여/)).toBeTruthy();
    expect(screen.getByText(/ISA 납입 잔여/)).toBeTruthy();
    expect(screen.getByText(/카드 25% 시작선 미도달/)).toBeTruthy();
    expect(screen.getByText("경고 3건 · 참고용 추정치")).toBeTruthy();
  });

  it("비시즌에는 아무것도 표시하지 않는다", () => {
    const data: YearEndChecklist = {
      year: 2027,
      month: 6,
      visible: false,
      pension_limit: "0",
      pension_contributed: "0",
      isa_limit: "0",
      isa_contributed: "0",
      items: [],
    };
    const { container } = render(
      React.createElement(YearEndChecklistCard, { query: buildQuery(data) }),
    );
    expect(container.textContent ?? "").toBe("");
  });
});
