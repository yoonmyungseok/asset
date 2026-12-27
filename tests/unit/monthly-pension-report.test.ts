import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";

import {
  buildMonthlyPensionReport,
  REPORT_DISCLAIMER,
  type MonthlyReportInput,
} from "../../scripts/monthly-pension-report";

function baseInput(overrides: Partial<MonthlyReportInput> = {}): MonthlyReportInput {
  return {
    year: 2027,
    month: 1,
    generatedAt: "2027-01-31",
    targets: {
      items: [
        {
          id: 1,
          account_id: 11,
          account_name: "중개형 ISA",
          target_weight_percent: new Decimal(60),
          tolerance_band_percent: new Decimal(5),
        },
      ],
      total_weight_percent: new Decimal(60),
      is_balanced: false,
      unbalanced_by: new Decimal(-40),
    },
    drift: {
      year: 2027,
      items: [
        {
          account_id: 11,
          account_name: "중개형 ISA",
          account_type_code: "ISA",
          target_weight_percent: new Decimal(60),
          tolerance_band_percent: new Decimal(5),
          current_value: new Decimal(6_000_000),
          risky_value: new Decimal(5_000_000),
          safe_value: new Decimal(1_000_000),
          current_weight_percent: new Decimal(100),
          drift_pp: new Decimal(40),
          is_out_of_band: true,
          risky_ratio_percent: new Decimal("83.33"),
          risk_breach_70: null,
          limit_remaining: new Decimal(18_650_115),
          isa_maturity_date: null,
          yearly_limit: {
            contribution_limit: new Decimal(20_000_000),
            contributed_amount: new Decimal(1_349_885),
          },
        },
      ],
      total_value: new Decimal(6_000_000),
      account_count: 1,
      out_of_band_count: 1,
      risk_breach_count: 0,
    },
    ...overrides,
  };
}

describe("buildMonthlyPensionReport (M4-5)", () => {
  it("목표·드리프트·잔여·면책을 포함한 마크다운을 만든다", () => {
    const body = buildMonthlyPensionReport(baseInput());
    expect(body).toContain("# 연금·ISA 월간 정기 리포트 (2027-01)");
    expect(body).toContain("중개형 ISA: 목표 60%");
    expect(body).toContain("합계: 60% (불균형 -40%p)");
    expect(body).toContain("밴드 이탈 1건");
    expect(body).toContain("연간 납입 잔여 18650115원");
    expect(body).toContain(REPORT_DISCLAIMER);
  });

  it("목표가 없으면 NO_TARGETS로 표시하고 계산 섹션을 건너뛴다", () => {
    const body = buildMonthlyPensionReport(
      baseInput({ targets: null, drift: null }),
    );
    expect(body).toContain("NO_TARGETS");
    expect(body).toContain("NO_DATA");
    expect(body).toContain(REPORT_DISCLAIMER);
  });

  it("ISA 만기일이 있으면 표시하고 없으면 미입력으로 표시한다", () => {
    const known = buildMonthlyPensionReport(
      baseInput({
        drift: {
          ...baseInput().drift!,
          items: [
            { ...baseInput().drift!.items[0], isa_maturity_date: "2030-01-01" },
          ],
        },
      }),
    );
    expect(known).toContain("ISA 만기 2030-01-01");

    const unknown = buildMonthlyPensionReport(baseInput());
    expect(unknown).toContain("ISA 만기 미입력");
  });
});
