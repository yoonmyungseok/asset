import { describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { getDriftReport } from "@/lib/services/drift-report";
import { getAccountTypeId } from "../helpers/seed-ids";

describe("getDriftReport (M4-3)", () => {
  it("목표 행이 없으면 null을 반환한다", async () => {
    await expect(getDriftReport(prisma, 2027)).resolves.toBeNull();
  });

  it("DB 행으로 현재 비중·잔여를 계산한다", async () => {
    const typeId = await getAccountTypeId("BROKERAGE");
    const account = await prisma.account.create({
      data: { account_type_id: typeId, name: "드리프트 계좌", cash_balance: 4_000_000 },
    });
    await prisma.accountTargetAllocation.create({
      data: {
        account_id: account.id,
        target_weight_percent: 100,
        tolerance_band_percent: 5,
      },
    });
    await prisma.accountYearlyLimit.create({
      data: {
        account_id: account.id,
        year: 2027,
        contribution_limit: 20_000_000,
        contributed_amount: 5_000_000,
      },
    });

    const report = await getDriftReport(prisma, 2027);
    expect(report?.account_count).toBe(1);
    expect(report?.total_value.toString()).toBe("4000000");
    expect(report?.items[0].current_weight_percent?.toString()).toBe("100");
    expect(report?.items[0].drift_pp?.toString()).toBe("0");
    expect(report?.items[0].is_out_of_band).toBe(false);
    expect(report?.items[0].risk_breach_70).toBeNull();
    expect(report?.items[0].limit_remaining?.toString()).toBe("15000000");
    expect(report?.items[0].isa_maturity_date).toBeNull();
  });

  it("채권혼합형 보유는 안전자산으로 분류한다 (438080, 사용자 확인 2026-12-27)", async () => {
    const typeId = await getAccountTypeId("DC_PENSION");
    const account = await prisma.account.create({
      data: { account_type_id: typeId, name: "분류 DC", cash_balance: 0 },
    });
    await prisma.accountTargetAllocation.create({
      data: {
        account_id: account.id,
        target_weight_percent: 100,
        tolerance_band_percent: 5,
      },
    });
    await prisma.holding.create({
      data: {
        account_id: account.id,
        asset_class: "stock",
        symbol: "379800.KS",
        name: "KODEX 미국S&P500",
        quantity: 100,
        avg_cost_price: 10_000,
        last_market_price: 10_000,
      },
    });
    await prisma.holding.create({
      data: {
        account_id: account.id,
        asset_class: "bond_mixed",
        symbol: "438080.KS",
        name: "ACE 미국S&P500미국채혼합50액티브",
        quantity: 100,
        avg_cost_price: 10_000,
        last_market_price: 10_000,
      },
    });

    const report = await getDriftReport(prisma, 2027);
    const item = report?.items.find((entry) => entry.account_id === account.id);
    // 위험 100만원 / 전체 200만원 = 50%로 준수 판정이다.
    expect(item?.risky_value.toString()).toBe("1000000");
    expect(item?.safe_value.toString()).toBe("1000000");
    expect(item?.risky_ratio_percent?.toString()).toBe("50");
    expect(item?.risk_breach_70).toBe(false);
  });
});
