import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";

import {
  computeYearEndChecklist,
  isYearEndSeason,
} from "@/lib/services/year-end-checklist";

function baseInput(overrides = {}) {
  return {
    year: 2027,
    month: 11,
    totalSalary: 50_000_000,
    cardThreshold: new Decimal(12_500_000),
    cardEligibleTotal: new Decimal(5_000_000),
    cardPhase: "before_threshold",
    cardRemainingToThreshold: new Decimal(7_500_000),
    cardRemainingDeductionLimit: new Decimal(3_000_000),
    pensionLimit: new Decimal(9_000_000),
    pensionContributed: new Decimal(6_000_000),
    isaLimit: new Decimal(20_000_000),
    isaContributed: new Decimal(12_000_000),
    ...overrides,
  };
}

describe("isYearEndSeason", () => {
  it("10~12월만 시즌으로 본다", () => {
    expect(isYearEndSeason(9)).toBe(false);
    expect(isYearEndSeason(10)).toBe(true);
    expect(isYearEndSeason(11)).toBe(true);
    expect(isYearEndSeason(12)).toBe(true);
  });
});

describe("computeYearEndChecklist", () => {
  it("1~9월에는 빈 목록과 visible=false를 반환한다", () => {
    const result = computeYearEndChecklist(baseInput({ month: 9 }));
    expect(result.visible).toBe(false);
    expect(result.items).toHaveLength(0);
  });

  it("연금·ISA 잔여와 카드 시작선 미도달 경고를 함께 반환한다", () => {
    const result = computeYearEndChecklist(baseInput({}));

    expect(result.visible).toBe(true);
    expect(result.items).toHaveLength(3);
    const codes = result.items.map((item) => item.code);
    expect(codes).toContain("PENSION_REMAINING");
    expect(codes).toContain("ISA_REMAINING");
    expect(codes).toContain("CARD_THRESHOLD");

    const pension = result.items.find((item) => item.code === "PENSION_REMAINING");
    expect(pension?.severity).toBe("warning");
    expect(pension?.remaining?.toFixed()).toBe("3000000");
    expect(pension?.actionHref).toBe("/investment");

    const card = result.items.find((item) => item.code === "CARD_THRESHOLD");
    expect(card?.severity).toBe("warning");
    expect(card?.remaining?.toFixed()).toBe("7500000");
    expect(card?.actionHref).toBe("/ledger/tax-card");
  });

  it("총급여 미입력 시 카드 항목은 입력 유도로 바뀐다", () => {
    const result = computeYearEndChecklist(
      baseInput({ totalSalary: null, cardPhase: "salary_required" }),
    );
    const card = result.items.find(
      (item) => item.code === "NO_SALARY" || item.code === "CARD_THRESHOLD",
    );
    expect(card?.code).toBe("NO_SALARY");
    expect(card?.severity).toBe("warning");
  });

  it("시작선 달성 시 카드 항목은 안내 수준으로 바뀐다", () => {
    const result = computeYearEndChecklist(
      baseInput({ cardPhase: "after_threshold" }),
    );
    const card = result.items.find((item) => item.code === "CARD_OK");
    expect(card?.severity).toBe("info");
  });

  it("한도 소진 시 완료 안내를 반환한다", () => {
    const result = computeYearEndChecklist(
      baseInput({ pensionContributed: new Decimal(9_000_000) }),
    );
    const pension = result.items.find((item) => item.code === "PENSION_DONE");
    expect(pension?.severity).toBe("info");
    expect(pension?.remaining?.toFixed()).toBe("0");
  });

  it("한도 행이 없으면 안내 항목을 반환한다", () => {
    const result = computeYearEndChecklist(
      baseInput({ pensionLimit: new Decimal(0), isaLimit: new Decimal(0) }),
    );
    const codes = result.items.map((item) => item.code);
    expect(codes).toContain("NO_PENSION_DATA");
    expect(codes).toContain("NO_ISA_DATA");
  });

  it("음수·비정상 입력은 0원으로 방어한다", () => {
    const result = computeYearEndChecklist(
      baseInput({
        pensionLimit: new Decimal(-5),
        cardRemainingToThreshold: new Decimal(-100),
      }),
    );
    const pension = result.items.find((item) => item.code === "NO_PENSION_DATA");
    expect(pension).toBeDefined();
    const card = result.items.find((item) => item.code === "CARD_THRESHOLD");
    expect(card?.remaining?.toFixed()).toBe("0");
  });
});
