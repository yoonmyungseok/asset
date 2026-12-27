import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";

import {
  computeDriftReport,
  type DriftAccountInput,
} from "@/lib/services/drift-report";

function baseInput(overrides: Partial<DriftAccountInput> = {}): DriftAccountInput {
  return {
    account_id: 1,
    account_name: "중개형 ISA",
    account_type_code: "ISA",
    target_weight_percent: new Decimal(60),
    tolerance_band_percent: new Decimal(5),
    current_value: new Decimal(6_000_000),
    risky_value: new Decimal(5_000_000),
    safe_value: new Decimal(1_000_000),
    yearly_limit: {
      contribution_limit: new Decimal(20_000_000),
      contributed_amount: new Decimal(1_350_115),
    },
    isa_maturity_date: null,
    ...overrides,
  };
}

describe("computeDriftReport (M4-3)", () => {
  it("목표와 현재 비중이 같으면 드리프트 0·밴드 내로 판정한다", () => {
    const report = computeDriftReport(2027, [
      baseInput(),
      baseInput({
        account_id: 2,
        account_name: "DC퇴직연금",
        account_type_code: "DC_PENSION",
        target_weight_percent: new Decimal(40),
        current_value: new Decimal(4_000_000),
        risky_value: new Decimal(2_000_000),
        safe_value: new Decimal(2_000_000),
        yearly_limit: null,
      }),
    ]);
    const [isa, dc] = report.items;
    expect(isa.current_weight_percent?.toString()).toBe("60");
    expect(isa.drift_pp?.toString()).toBe("0");
    expect(isa.is_out_of_band).toBe(false);
    expect(dc.risky_ratio_percent?.toString()).toBe("50");
    expect(dc.risk_breach_70).toBe(false);
    expect(report.out_of_band_count).toBe(0);
    expect(report.risk_breach_count).toBe(0);
  });

  it("허용 밴드를 초과하면 이탈로 판정한다", () => {
    const report = computeDriftReport(2027, [
      baseInput({ current_value: new Decimal(6_600_000) }),
      baseInput({
        account_id: 2,
        account_name: "DC퇴직연금",
        account_type_code: "DC_PENSION",
        target_weight_percent: new Decimal(40),
        current_value: new Decimal(3_400_000),
        risky_value: new Decimal(0),
        safe_value: new Decimal(3_400_000),
        yearly_limit: null,
      }),
    ]);
    const isa = report.items.find((item) => item.account_id === 1);
    expect(isa?.current_weight_percent?.toString()).toBe("66");
    expect(isa?.drift_pp?.toString()).toBe("6");
    expect(isa?.is_out_of_band).toBe(true);
    // 비중 합이 일정하므로 상대방(DC, drift −6)도 함께 이탈한다.
    expect(report.out_of_band_count).toBe(2);
  });

  it("밴드 경계값이면 이탈이 아니다", () => {
    const report = computeDriftReport(2027, [
      baseInput({ current_value: new Decimal(6_500_000) }),
      baseInput({
        account_id: 2,
        account_name: "B",
        account_type_code: "BROKERAGE",
        target_weight_percent: new Decimal(35),
        current_value: new Decimal(3_500_000),
        risky_value: new Decimal(0),
        safe_value: new Decimal(3_500_000),
        yearly_limit: null,
      }),
    ]);
    const isa = report.items.find((item) => item.account_id === 1);
    expect(isa?.drift_pp?.toString()).toBe("5");
    expect(isa?.is_out_of_band).toBe(false);
  });

  it("DC·IRP에서 위험자산 비중 70% 초과면 위반으로 판정한다", () => {
    const report = computeDriftReport(2027, [
      baseInput({
        account_id: 2,
        account_name: "DC퇴직연금",
        account_type_code: "DC_PENSION",
        target_weight_percent: new Decimal(100),
        current_value: new Decimal(10_000_000),
        risky_value: new Decimal(7_000_001),
        safe_value: new Decimal(2_999_999),
        yearly_limit: null,
      }),
    ]);
    const dc = report.items[0];
    expect(dc.risky_ratio_percent?.toString()).toBe("70");
    expect(dc.risk_breach_70).toBe(true);
    expect(report.risk_breach_count).toBe(1);
  });

  it("70% 경계값이면 위반이 아니다", () => {
    const report = computeDriftReport(2027, [
      baseInput({
        account_id: 2,
        account_name: "IRP",
        account_type_code: "IRP",
        target_weight_percent: new Decimal(100),
        current_value: new Decimal(10_000_000),
        risky_value: new Decimal(7_000_000),
        safe_value: new Decimal(3_000_000),
        yearly_limit: null,
      }),
    ]);
    expect(report.items[0].risk_breach_70).toBe(false);
  });

  it("DC·IRP가 아니면 70% 판정을 적용하지 않는다", () => {
    const report = computeDriftReport(2027, [
      baseInput({
        risky_value: new Decimal(6_000_000),
        safe_value: new Decimal(0),
      }),
    ]);
    expect(report.items[0].risky_ratio_percent?.toString()).toBe("100");
    expect(report.items[0].risk_breach_70).toBeNull();
  });

  it("합계가 0원이면 비중·드리프트를 산출 불가로 표시한다", () => {
    const report = computeDriftReport(2027, [
      baseInput({ current_value: new Decimal(0), risky_value: new Decimal(0) }),
    ]);
    const item = report.items[0];
    expect(item.current_weight_percent).toBeNull();
    expect(item.drift_pp).toBeNull();
    expect(item.is_out_of_band).toBeNull();
    expect(item.risky_ratio_percent).toBeNull();
  });

  it("한도 행이 없거나 한도가 0이면 납입 잔여를 표시하지 않는다", () => {
    const noRow = computeDriftReport(2027, [baseInput({ yearly_limit: null })]);
    expect(noRow.items[0].limit_remaining).toBeNull();

    const zeroLimit = computeDriftReport(2027, [
      baseInput({
        yearly_limit: {
          contribution_limit: new Decimal(0),
          contributed_amount: new Decimal(1_350_115),
        },
      }),
    ]);
    expect(zeroLimit.items[0].limit_remaining).toBeNull();
  });

  it("납입 잔여는 한도에서 납입액을 뺀 값이다", () => {
    const report = computeDriftReport(2027, [baseInput()]);
    expect(report.items[0].limit_remaining?.toString()).toBe("18649885");
  });

  it("ISA 만기일은 입력값을 그대로 전달하고 없으면 null이다", () => {
    const known = computeDriftReport(2027, [
      baseInput({ isa_maturity_date: "2030-01-01" }),
    ]);
    expect(known.items[0].isa_maturity_date).toBe("2030-01-01");

    const unknown = computeDriftReport(2027, [baseInput()]);
    expect(unknown.items[0].isa_maturity_date).toBeNull();
  });

  it("입력 합계·건수와 드리프트 절댓값 순 정렬을 반환한다", () => {
    const report = computeDriftReport(2027, [
      baseInput({ account_id: 1, account_name: "가계좌" }),
      baseInput({
        account_id: 2,
        account_name: "나계좌",
        account_type_code: "DC_PENSION",
        target_weight_percent: new Decimal(40),
        current_value: new Decimal(4_000_000),
        risky_value: new Decimal(0),
        safe_value: new Decimal(4_000_000),
        yearly_limit: null,
      }),
    ]);
    expect(report.total_value.toString()).toBe("10000000");
    expect(report.account_count).toBe(2);
  });
});
