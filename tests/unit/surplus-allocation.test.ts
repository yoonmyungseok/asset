import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";

import {
  computeSurplusAllocation,
  summarizeCardBalances,
  type SurplusAllocationInput,
} from "@/lib/services/surplus-allocation";

function baseInput(
  overrides: Partial<SurplusAllocationInput> = {},
): SurplusAllocationInput {
  return {
    income: new Decimal(5_000_000),
    netExpense: new Decimal(3_000_000),
    emergencyFund: new Decimal(18_000_000),
    avgMonthlyExpense: new Decimal(3_000_000),
    debts: [],
    pensionRemaining: new Decimal(6_000_000),
    isaRemaining: new Decimal(20_000_000),
    ...overrides,
  };
}

describe("computeSurplusAllocation", () => {
  it("잉여금이 0원이면 전 단계 배분이 0원이다", () => {
    const result = computeSurplusAllocation(
      baseInput({ income: new Decimal(3_000_000) }),
    );

    expect(result.surplus.toFixed()).toBe("0");
    expect(result.emergency.allocated.toFixed()).toBe("0");
    expect(result.debts.allocated.toFixed()).toBe("0");
    expect(result.pension.allocated.toFixed()).toBe("0");
    expect(result.isa.allocated.toFixed()).toBe("0");
    expect(result.general.allocated.toFixed()).toBe("0");
  });

  it("적자이면 잉여금을 기록하고 전 단계 배분이 0원이다", () => {
    const result = computeSurplusAllocation(
      baseInput({ income: new Decimal(2_000_000) }),
    );

    expect(result.surplus.toFixed()).toBe("-1000000");
    expect(result.emergency.allocated.toFixed()).toBe("0");
    expect(result.emergency.skippedReason).toBe("NO_SURPLUS");
    expect(result.general.allocated.toFixed()).toBe("0");
  });

  it("비상금 미달이면 부족분을 먼저 채우고 잔여가 없으면 이후 단계는 0원이다", () => {
    const result = computeSurplusAllocation(
      baseInput({
        income: new Decimal(4_000_000),
        netExpense: new Decimal(3_000_000),
        emergencyFund: new Decimal(17_500_000),
      }),
    );

    expect(result.surplus.toFixed()).toBe("1000000");
    expect(result.emergency.target.toFixed()).toBe("18000000");
    expect(result.emergency.shortfall.toFixed()).toBe("500000");
    expect(result.emergency.allocated.toFixed()).toBe("500000");
    expect(result.debts.allocated.toFixed()).toBe("0");
    expect(result.pension.allocated.toFixed()).toBe("500000");
    expect(result.isa.allocated.toFixed()).toBe("0");
    expect(result.general.allocated.toFixed()).toBe("0");
    expect(result.isa.skippedReason).toBe("NO_SURPLUS_LEFT");
  });

  it("비상금이 충족되면 첫 단계가 0원이고 다음 단계로 이월된다", () => {
    const result = computeSurplusAllocation(baseInput());

    expect(result.emergency.shortfall.toFixed()).toBe("0");
    expect(result.emergency.allocated.toFixed()).toBe("0");
    expect(result.emergency.skippedReason).toBe("NO_SHORTFALL");
    expect(result.pension.allocated.toFixed()).toBe("2000000");
  });

  it("월평균 지출이 0원이면 비상금 목표가 0원이다", () => {
    const result = computeSurplusAllocation(
      baseInput({ avgMonthlyExpense: new Decimal(0) }),
    );

    expect(result.emergency.target.toFixed()).toBe("0");
    expect(result.emergency.allocated.toFixed()).toBe("0");
  });

  it("고금리 부채 1건을 전액 상환하고 잔여를 연금 단계로 이월한다", () => {
    const result = computeSurplusAllocation(
      baseInput({
        debts: [
          {
            key: "card-loan",
            balance: new Decimal(800_000),
            annualRatePercent: new Decimal(12),
          },
        ],
      }),
    );

    expect(result.debts.allocated.toFixed()).toBe("800000");
    expect(result.debts.items[0].skippedReason).toBeNull();
    expect(result.pension.allocated.toFixed()).toBe("1200000");
  });

  it("복수 부채는 금리가 높은 순서대로 소진한다", () => {
    const result = computeSurplusAllocation(
      baseInput({
        income: new Decimal(4_000_000),
        netExpense: new Decimal(3_000_000),
        debts: [
          {
            key: "low",
            balance: new Decimal(900_000),
            annualRatePercent: new Decimal(8),
          },
          {
            key: "high",
            balance: new Decimal(500_000),
            annualRatePercent: new Decimal(15),
          },
        ],
        pensionRemaining: new Decimal(0),
        isaRemaining: new Decimal(0),
      }),
    );

    expect(result.debts.items[0].key).toBe("high");
    expect(result.debts.items[0].allocated.toFixed()).toBe("500000");
    expect(result.debts.items[1].key).toBe("low");
    expect(result.debts.items[1].allocated.toFixed()).toBe("500000");
    expect(result.general.allocated.toFixed()).toBe("0");
  });

  it("기준 연 7%는 고금리에 포함되고 미만·금리 없음·잔액 0은 건너뛴다", () => {
    const result = computeSurplusAllocation(
      baseInput({
        debts: [
          {
            key: "at-threshold",
            balance: new Decimal(300_000),
            annualRatePercent: new Decimal(7),
          },
          {
            key: "low-rate",
            balance: new Decimal(300_000),
            annualRatePercent: new Decimal(6.9),
          },
          { key: "no-rate", balance: new Decimal(300_000), annualRatePercent: null },
          {
            key: "no-balance",
            balance: new Decimal(0),
            annualRatePercent: new Decimal(15),
          },
        ],
        pensionRemaining: new Decimal(0),
        isaRemaining: new Decimal(0),
      }),
    );

    const byKey = new Map(result.debts.items.map((item) => [item.key, item]));
    expect(byKey.get("at-threshold")?.allocated.toFixed()).toBe("300000");
    expect(byKey.get("low-rate")?.skippedReason).toBe("BELOW_THRESHOLD");
    expect(byKey.get("no-rate")?.skippedReason).toBe("NO_RATE");
    expect(byKey.get("no-balance")?.skippedReason).toBe("NO_BALANCE");
  });

  it("연금 한도 잔여보다 잉여가 크면 잔여만큼 배분하고 나머지를 이월한다", () => {
    const result = computeSurplusAllocation(
      baseInput({ pensionRemaining: new Decimal(700_000) }),
    );

    expect(result.pension.allocated.toFixed()).toBe("700000");
    expect(result.pension.skippedReason).toBeNull();
    expect(result.isa.allocated.toFixed()).toBe("1300000");
  });

  it("연금 한도가 소진되면 건너뛰고 ISA로 넘어간다", () => {
    const result = computeSurplusAllocation(
      baseInput({ pensionRemaining: new Decimal(0) }),
    );

    expect(result.pension.allocated.toFixed()).toBe("0");
    expect(result.pension.skippedReason).toBe("NO_LIMIT_LEFT");
    expect(result.isa.allocated.toFixed()).toBe("2000000");
  });

  it("연금·ISA 데이터가 없으면 사유를 남기고 건너뛰어 일반 투자로 넘어간다", () => {
    const result = computeSurplusAllocation(
      baseInput({ pensionRemaining: null, isaRemaining: null }),
    );

    expect(result.pension.allocated.toFixed()).toBe("0");
    expect(result.pension.skippedReason).toBe("NO_DATA");
    expect(result.isa.allocated.toFixed()).toBe("0");
    expect(result.isa.skippedReason).toBe("NO_DATA");
    expect(result.general.allocated.toFixed()).toBe("2000000");
  });

  it("전 단계 소진 후 잔여는 일반 투자에 배분되고 합계가 잉여금과 일치한다", () => {
    const result = computeSurplusAllocation(
      baseInput({
        pensionRemaining: new Decimal(500_000),
        isaRemaining: new Decimal(400_000),
      }),
    );

    expect(result.pension.allocated.toFixed()).toBe("500000");
    expect(result.isa.allocated.toFixed()).toBe("400000");
    expect(result.general.allocated.toFixed()).toBe("1100000");
    const total = result.emergency.allocated
      .plus(result.debts.allocated)
      .plus(result.pension.allocated)
      .plus(result.isa.allocated)
      .plus(result.general.allocated);
    expect(total.toFixed()).toBe(result.surplus.toFixed());
  });

  it("Decimal 소수 금액을 정밀도 손실 없이 배분한다", () => {
    const result = computeSurplusAllocation(
      baseInput({
        income: new Decimal("3000000.55"),
        netExpense: new Decimal("2000000.15"),
        emergencyFund: new Decimal("17999999.90"),
        avgMonthlyExpense: new Decimal("3000000.10"),
        pensionRemaining: new Decimal("100000.25"),
        isaRemaining: new Decimal("200000.35"),
      }),
    );

    expect(result.surplus.toFixed(2)).toBe("1000000.40");
    expect(result.emergency.shortfall.toFixed(2)).toBe("0.70");
    expect(result.emergency.allocated.toFixed(2)).toBe("0.70");
    expect(result.pension.allocated.toFixed(2)).toBe("100000.25");
    expect(result.isa.allocated.toFixed(2)).toBe("200000.35");
    expect(result.general.allocated.toFixed(2)).toBe("699999.10");
  });

  it("일반 카드대금은 금리와 무관하게 CARD_BALANCE로 분리하고 배분하지 않는다", () => {
    const result = computeSurplusAllocation(
      baseInput({
        debts: [
          {
            key: "신용카드 결제액",
            balance: new Decimal(500_000),
            annualRatePercent: null,
            isCardBalance: true,
          },
          {
            key: "고금리 대출",
            balance: new Decimal(300_000),
            annualRatePercent: new Decimal(12),
          },
        ],
      }),
    );

    const byKey = new Map(result.debts.items.map((item) => [item.key, item]));
    expect(byKey.get("신용카드 결제액")?.skippedReason).toBe("CARD_BALANCE");
    expect(byKey.get("신용카드 결제액")?.isCardBalance).toBe(true);
    expect(byKey.get("신용카드 결제액")?.allocated.toFixed()).toBe("0");
    expect(byKey.get("고금리 대출")?.skippedReason).toBeNull();
    expect(byKey.get("고금리 대출")?.allocated.toFixed()).toBe("300000");
    // 카드대금은 고금리 부채 집계에서 제외된다
    expect(result.debts.allocated.toFixed()).toBe("300000");
  });

  it("카드대금은 금리순 정렬에서 뒤로 밀리고 이자부채가 먼저 소진된다", () => {
    const result = computeSurplusAllocation(
      baseInput({
        income: new Decimal(4_000_000),
        netExpense: new Decimal(3_000_000),
        debts: [
          {
            key: "카드대금",
            balance: new Decimal(900_000),
            annualRatePercent: new Decimal(15),
            isCardBalance: true,
          },
          {
            key: "대출",
            balance: new Decimal(500_000),
            annualRatePercent: new Decimal(8),
          },
        ],
        pensionRemaining: new Decimal(0),
        isaRemaining: new Decimal(0),
      }),
    );

    expect(result.debts.items[0].key).toBe("대출");
    expect(result.debts.items[1].key).toBe("카드대금");
    expect(result.debts.items[1].skippedReason).toBe("CARD_BALANCE");
  });

  it("summarizeCardBalances는 카드대금만 건수·합계로 집계한다", () => {
    const summary = summarizeCardBalances([
      { balance: new Decimal(1854212), skippedReason: "CARD_BALANCE", isCardBalance: true },
      { balance: new Decimal(729310), skippedReason: "CARD_BALANCE", isCardBalance: true },
      { balance: new Decimal(500000), skippedReason: null, isCardBalance: false },
      { balance: new Decimal(300000), skippedReason: "NO_RATE", isCardBalance: false },
    ]);

    expect(summary.count).toBe(2);
    expect(summary.total.toFixed()).toBe("2583522");
    expect(summarizeCardBalances([]).count).toBe(0);
    expect(summarizeCardBalances([]).total.toFixed()).toBe("0");
  });
});
