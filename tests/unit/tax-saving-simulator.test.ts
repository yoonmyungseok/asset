import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";

import {
  computeTaxSavingSimulation,
  ISA_CONVERSION_BONUS_CAP,
  PENSION_CREDIT_LIMIT,
} from "@/lib/services/tax-saving-simulator";

describe("computeTaxSavingSimulation", () => {
  it("카드 절세액은 소득공제액에 간이 한계세율을 곱한다", () => {
    const result = computeTaxSavingSimulation({
      totalSalary: 50_000_000,
      cardExpectedDeduction: new Decimal(1_000_000),
      pensionContribution: new Decimal(0),
      isaConversionAmount: new Decimal(0),
    });

    // 5,000만원 이하 구간 6.6%
    expect(result.card.marginalRate).toBe(0.066);
    expect(result.card.saving?.toFixed()).toBe("66000");
    // 연금 입력 0원 → 공제 0원, 합계는 카드분만
    expect(result.pension.credit.toFixed()).toBe("0");
    expect(result.totalSaving?.toFixed()).toBe("66000");
  });

  it("총급여가 없으면 카드 절세액과 합계를 계산하지 않는다", () => {
    const result = computeTaxSavingSimulation({
      totalSalary: null,
      cardExpectedDeduction: new Decimal(1_000_000),
      pensionContribution: new Decimal(4_000_000),
      isaConversionAmount: new Decimal(0),
    });

    expect(result.card.saving).toBeNull();
    expect(result.totalSaving).toBeNull();
    expect(result.warnings).toContain("NO_SALARY");
    // 연금 세액공제는 총급여 미입력 시 13.2%로 계산한다
    expect(result.pension.creditRate).toBe(0.132);
    expect(result.pension.credit.toFixed()).toBe("528000");
  });

  it("총급여 5,500만원 기준으로 연금 세액공제율이 갈린다", () => {
    const low = computeTaxSavingSimulation({
      totalSalary: 55_000_000,
      cardExpectedDeduction: new Decimal(0),
      pensionContribution: new Decimal(1_000_000),
      isaConversionAmount: new Decimal(0),
    });
    const high = computeTaxSavingSimulation({
      totalSalary: 55_000_001,
      cardExpectedDeduction: new Decimal(0),
      pensionContribution: new Decimal(1_000_000),
      isaConversionAmount: new Decimal(0),
    });

    expect(low.pension.creditRate).toBe(0.165);
    expect(low.pension.credit.toFixed()).toBe("165000");
    expect(high.pension.creditRate).toBe(0.132);
    expect(high.pension.credit.toFixed()).toBe("132000");
  });

  it("연금 납입은 기본 한도 900만원으로 캡된다", () => {
    const result = computeTaxSavingSimulation({
      totalSalary: 60_000_000,
      cardExpectedDeduction: new Decimal(0),
      pensionContribution: new Decimal(12_000_000),
      isaConversionAmount: new Decimal(0),
    });

    expect(result.pension.baseLimit.toFixed()).toBe(String(PENSION_CREDIT_LIMIT));
    expect(result.pension.eligible.toFixed()).toBe("9000000");
    expect(result.pension.credit.toFixed()).toBe("1188000");
  });

  it("ISA 전환액은 납입에 합산되고 전환액 10%만큼 한도가 늘어난다", () => {
    const result = computeTaxSavingSimulation({
      totalSalary: 60_000_000,
      cardExpectedDeduction: new Decimal(0),
      pensionContribution: new Decimal(9_000_000),
      isaConversionAmount: new Decimal(10_000_000),
    });

    // 보너스 한도 100만원 → 총 한도 1,000만원, 납입 합계 1,900만원 → 1,000만원 인정
    expect(result.pension.isaBonusLimit.toFixed()).toBe("1000000");
    expect(result.pension.totalLimit.toFixed()).toBe("10000000");
    expect(result.pension.eligible.toFixed()).toBe("10000000");
    expect(result.pension.credit.toFixed()).toBe("1320000");
  });

  it("ISA 보너스 한도는 300만원으로 캡된다", () => {
    const result = computeTaxSavingSimulation({
      totalSalary: 60_000_000,
      cardExpectedDeduction: new Decimal(0),
      pensionContribution: new Decimal(0),
      isaConversionAmount: new Decimal(50_000_000),
    });

    expect(result.pension.isaBonusLimit.toFixed()).toBe(
      String(ISA_CONVERSION_BONUS_CAP),
    );
    expect(result.pension.eligible.toFixed()).toBe("12000000");
  });

  it("음수 입력은 0원으로 방어한다", () => {
    const result = computeTaxSavingSimulation({
      totalSalary: 50_000_000,
      cardExpectedDeduction: new Decimal(-500),
      pensionContribution: new Decimal(-100),
      isaConversionAmount: new Decimal(-100),
    });

    expect(result.card.expectedDeduction.toFixed()).toBe("0");
    expect(result.card.saving?.toFixed()).toBe("0");
    expect(result.pension.credit.toFixed()).toBe("0");
    expect(result.totalSaving?.toFixed()).toBe("0");
  });

  it("합계는 카드 절세액과 연금 세액공제의 합이다", () => {
    const result = computeTaxSavingSimulation({
      totalSalary: 50_000_000,
      cardExpectedDeduction: new Decimal(1_000_000),
      pensionContribution: new Decimal(1_000_000),
      isaConversionAmount: new Decimal(0),
    });

    // 카드 66,000 + 연금 165,000
    expect(result.totalSaving?.toFixed()).toBe("231000");
  });
});
