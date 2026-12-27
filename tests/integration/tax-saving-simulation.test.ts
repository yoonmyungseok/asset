import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { GET as getSimulation } from "@/app/api/v1/tax/saving-simulation/route";
import { prisma } from "@/lib/db";

import { runTaxCardSeed } from "../../prisma/seed";

const YEAR = 2027;

async function seedPensionAccount() {
  const pensionType = await prisma.accountType.upsert({
    where: { code: "PENSION_SAVINGS" },
    update: {},
    create: {
      code: "PENSION_SAVINGS",
      name: "연금저축",
      category: "pension",
      supports_holdings: true,
      supports_contribution_limit: true,
      sort_order: 3,
    },
  });
  const account = await prisma.account.create({
    data: { account_type_id: pensionType.id, name: "테스트연금" },
  });
  await prisma.accountYearlyLimit.create({
    data: { account_id: account.id, year: YEAR, contribution_limit: 6_000_000, contributed_amount: 2_000_000 },
  });
}

describe("tax saving simulation API", () => {
  it("카드·연금·ISA 전환을 합산한 예상 환급액을 반환한다", async () => {
    await runTaxCardSeed(prisma);
    await prisma.taxCardRuleYear.update({
      where: { year: YEAR },
      data: { total_salary: 50_000_000 },
    });
    await seedPensionAccount();

    const res = await getSimulation(
      new NextRequest(
        `http://localhost:4000/api/v1/tax/saving-simulation?year=${YEAR}&pension_contribution=4000000&isa_conversion_amount=10000000`,
      ),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      year: number;
      total_salary: number;
      pension_contributed_so_far: string;
      isa_conversion_applied: string;
      card: {
        expected_deduction: string;
        marginal_rate: number | null;
        saving: string | null;
      };
      pension: {
        contribution: string;
        eligible: string;
        isa_bonus_limit: string;
        total_limit: string;
        credit: string;
      };
      total_saving: string | null;
      warnings: string[];
      assumptions: string[];
    };

    expect(body.year).toBe(YEAR);
    expect(body.total_salary).toBe(50_000_000);
    // 기납입 200만원 확인, 입력값은 납입 예정 총액으로 사용
    expect(Number(body.pension_contributed_so_far)).toBe(2_000_000);
    expect(Number(body.isa_conversion_applied)).toBe(10_000_000);

    // 카드 거래 0건 → 공제 0원, 절세 0원
    expect(Number(body.card.expected_deduction)).toBe(0);
    expect(body.card.marginal_rate).toBe(0.066);
    expect(Number(body.card.saving)).toBe(0);

    // 연금 400만 + 전환 1,000만 = 1,400만, 한도 900만 + 보너스 100만 = 1,000만원 인정
    expect(Number(body.pension.eligible)).toBe(10_000_000);
    expect(Number(body.pension.isa_bonus_limit)).toBe(1_000_000);
    expect(Number(body.pension.total_limit)).toBe(10_000_000);
    // 총급여 5,000만 → 16.5%
    expect(Number(body.pension.credit)).toBe(1_650_000);
    expect(Number(body.total_saving)).toBe(1_650_000);
    expect(body.assumptions.length).toBeGreaterThan(0);
  });

  it("기준표가 없으면 404를 반환한다", async () => {
    const res = await getSimulation(
      new NextRequest(
        "http://localhost:4000/api/v1/tax/saving-simulation?year=2030",
      ),
    );
    expect(res.status).toBe(404);
  });

  it("범위 밖 입력은 422로 거부한다", async () => {
    const res = await getSimulation(
      new NextRequest(
        `http://localhost:4000/api/v1/tax/saving-simulation?year=${YEAR}&pension_contribution=-5`,
      ),
    );
    expect(res.status).toBe(422);
  });
});
