import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";

import { summarizeTargetAllocations } from "@/lib/services/target-allocations";

function row(
  id: number,
  accountId: number,
  name: string,
  target: string,
  band = "5",
) {
  return {
    id,
    account_id: accountId,
    target_weight_percent: new Decimal(target),
    tolerance_band_percent: new Decimal(band),
    account: { name },
  };
}

describe("summarizeTargetAllocations (M4-2)", () => {
  it("합계가 정확히 100%이면 균형으로 판정한다", () => {
    const summary = summarizeTargetAllocations([
      row(1, 11, "중개형 ISA", "60"),
      row(2, 12, "DC퇴직연금", "40"),
    ]);
    expect(summary.total_weight_percent.toString()).toBe("100");
    expect(summary.is_balanced).toBe(true);
    expect(summary.unbalanced_by.toString()).toBe("0");
  });

  it("합계가 100%가 아니면 차이만큼 불균형으로 판정한다", () => {
    const summary = summarizeTargetAllocations([
      row(1, 11, "중개형 ISA", "60"),
      row(2, 12, "DC퇴직연금", "39.99"),
    ]);
    expect(summary.total_weight_percent.toString()).toBe("99.99");
    expect(summary.is_balanced).toBe(false);
    expect(summary.unbalanced_by.toString()).toBe("-0.01");
  });

  it("행이 없으면 합계 0·불균형으로 판정한다", () => {
    const summary = summarizeTargetAllocations([]);
    expect(summary.items).toEqual([]);
    expect(summary.total_weight_percent.toString()).toBe("0");
    expect(summary.is_balanced).toBe(false);
    expect(summary.unbalanced_by.toString()).toBe("-100");
  });

  it("목표 비중 내림차순·동률이면 계좌명 오름차순으로 정렬한다", () => {
    const summary = summarizeTargetAllocations([
      row(1, 11, "나계좌", "30"),
      row(2, 12, "가계좌", "30"),
      row(3, 13, "다계좌", "40"),
    ]);
    expect(summary.items.map((item) => item.account_name)).toEqual([
      "다계좌",
      "가계좌",
      "나계좌",
    ]);
  });
});
