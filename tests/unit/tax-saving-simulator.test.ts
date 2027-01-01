import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";

import {
  computeTaxSavingSimulation,
  ISA_CONVERSION_BONUS_CAP,
  PENSION_CREDIT_LIMIT,
  PENSION_SAVINGS_LIMIT,
  PRODUCTIVE_ISA_DEDUCTION_CAP,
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

  it("연금저축 단독 납입은 600만원으로 캡되고 청년 우대 대상이 아니다", () => {
    const result = computeTaxSavingSimulation({
      totalSalary: 60_000_000,
      cardExpectedDeduction: new Decimal(0),
      pensionSavingsContribution: new Decimal(8_000_000),
      irpContribution: new Decimal(0),
      isaConversionAmount: new Decimal(0),
      isYouth: true,
    });

    expect(result.pension.savings.limit.toFixed()).toBe(String(PENSION_SAVINGS_LIMIT));
    expect(result.pension.savings.eligible.toFixed()).toBe("6000000");
    expect(result.pension.savings.creditRate).toBe(0.132);
    expect(result.pension.savings.credit.toFixed()).toBe("792000");
    expect(result.pension.credit.toFixed()).toBe("792000");
  });

  it("총급여 5,500만원 초과 청년은 IRP에 16.5%·연금저축에 13.2%를 분리 적용한다", () => {
    const mixed = computeTaxSavingSimulation({
      totalSalary: 60_000_000,
      cardExpectedDeduction: new Decimal(0),
      pensionSavingsContribution: new Decimal(6_000_000),
      irpContribution: new Decimal(3_000_000),
      isaConversionAmount: new Decimal(0),
      isYouth: true,
    });
    const irpOnly = computeTaxSavingSimulation({
      totalSalary: 60_000_000,
      cardExpectedDeduction: new Decimal(0),
      pensionSavingsContribution: new Decimal(0),
      irpContribution: new Decimal(9_000_000),
      isaConversionAmount: new Decimal(0),
      isYouth: true,
    });

    // 연금저축 600만×13.2%(792,000) + IRP 300만×16.5%(495,000) = 1,287,000
    expect(mixed.pension.savings.credit.toFixed()).toBe("792000");
    expect(mixed.pension.irp.creditRate).toBe(0.165);
    expect(mixed.pension.irp.credit.toFixed()).toBe("495000");
    expect(mixed.pension.credit.toFixed()).toBe("1287000");

    // IRP 단독 900만×16.5% = 1,485,000
    expect(irpOnly.pension.creditRate).toBe(0.165);
    expect(irpOnly.pension.credit.toFixed()).toBe("1485000");
  });

  it("합산 900만원 초과 시 청년 IRP 납입분을 우선 배정하고 잔여 한도를 연금저축에 배정한다", () => {
    const result = computeTaxSavingSimulation({
      totalSalary: 60_000_000,
      cardExpectedDeduction: new Decimal(0),
      pensionSavingsContribution: new Decimal(6_000_000),
      irpContribution: new Decimal(7_000_000),
      isaConversionAmount: new Decimal(0),
      isYouth: true,
    });

    // IRP 700만×16.5%(1,155,000) + 연금저축 잔여 200만×13.2%(264,000) = 1,419,000
    expect(result.pension.irp.eligible.toFixed()).toBe("7000000");
    expect(result.pension.savings.eligible.toFixed()).toBe("2000000");
    expect(result.pension.eligible.toFixed()).toBe("9000000");
    expect(result.pension.credit.toFixed()).toBe("1419000");
  });

  it("청년이고 총급여 7,500만원 이하이면 생산적금융 ISA 10%(최대 200만) 소득공제 절세액을 합산한다", () => {
    const eligible = computeTaxSavingSimulation({
      totalSalary: 75_000_000,
      cardExpectedDeduction: new Decimal(1_000_000),
      pensionSavingsContribution: new Decimal(0),
      irpContribution: new Decimal(0),
      isaConversionAmount: new Decimal(0),
      productiveIsaContribution: new Decimal(25_000_000),
      isYouth: true,
    });

    // 2,500만×10%=250만 → 200만 캡, 7,500만원 구간 한계세율 16.5% → 330,000원
    expect(eligible.productiveIsa.eligible).toBe(true);
    expect(eligible.productiveIsa.deductionLimit.toFixed()).toBe(
      String(PRODUCTIVE_ISA_DEDUCTION_CAP),
    );
    expect(eligible.productiveIsa.deduction.toFixed()).toBe("2000000");
    expect(eligible.productiveIsa.saving?.toFixed()).toBe("330000");
    // 카드 165,000 + 생산적금융 ISA 330,000 = 495,000
    expect(eligible.totalSaving?.toFixed()).toBe("495000");
  });

  it("생산적금융 ISA 청년 소득공제 미적용 사유를 경계값별로 구분한다", () => {
    const notYouth = computeTaxSavingSimulation({
      totalSalary: 60_000_000,
      cardExpectedDeduction: new Decimal(0),
      isaConversionAmount: new Decimal(0),
      productiveIsaContribution: new Decimal(10_000_000),
      isYouth: false,
    });
    const overSalary = computeTaxSavingSimulation({
      totalSalary: 75_000_001,
      cardExpectedDeduction: new Decimal(0),
      isaConversionAmount: new Decimal(0),
      productiveIsaContribution: new Decimal(10_000_000),
      isYouth: true,
    });
    const noSalary = computeTaxSavingSimulation({
      totalSalary: null,
      cardExpectedDeduction: new Decimal(0),
      isaConversionAmount: new Decimal(0),
      productiveIsaContribution: new Decimal(10_000_000),
      isYouth: true,
    });
    const noContrib = computeTaxSavingSimulation({
      totalSalary: 60_000_000,
      cardExpectedDeduction: new Decimal(0),
      isaConversionAmount: new Decimal(0),
      productiveIsaContribution: new Decimal(0),
      isYouth: true,
    });

    expect(notYouth.productiveIsa.ineligibleReason).toBe("NOT_YOUTH");
    expect(notYouth.productiveIsa.saving?.toFixed()).toBe("0");
    expect(overSalary.productiveIsa.ineligibleReason).toBe("OVER_SALARY_75M");
    expect(overSalary.productiveIsa.saving?.toFixed()).toBe("0");
    expect(noSalary.productiveIsa.ineligibleReason).toBe("NO_SALARY");
    expect(noSalary.productiveIsa.saving).toBeNull();
    expect(noContrib.productiveIsa.ineligibleReason).toBe("NO_CONTRIBUTION");
    expect(noContrib.productiveIsa.saving?.toFixed()).toBe("0");
  });
});
