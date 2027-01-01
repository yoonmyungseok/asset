import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { GET as getSimulation } from "@/app/api/v1/tax/saving-simulation/route";
import { prisma } from "@/lib/db";
import { seedAccountTypes } from "@/lib/services/core";
import { getYearEndChecklist } from "@/lib/services/year-end-checklist";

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

    const invalidYouth = await getSimulation(
      new NextRequest(
        `http://localhost:4000/api/v1/tax/saving-simulation?year=${YEAR}&is_youth=maybe`,
      ),
    );
    expect(invalidYouth.status).toBe(422);
  });

  it("청년 우대(is_youth=true)와 PRODUCTIVE_ISA·IRP·연금저축 DB 기납입 분리 집계를 반영한다", async () => {
    await runTaxCardSeed(prisma);
    await seedAccountTypes(prisma);
    await prisma.taxCardRuleYear.update({
      where: { year: YEAR },
      data: { total_salary: 60_000_000 },
    });

    const savingsType = await prisma.accountType.findUniqueOrThrow({
      where: { code: "PENSION_SAVINGS" },
    });
    const irpType = await prisma.accountType.findUniqueOrThrow({
      where: { code: "IRP" },
    });
    const productiveIsaType = await prisma.accountType.findUniqueOrThrow({
      where: { code: "PRODUCTIVE_ISA" },
    });

    const savingsAcc = await prisma.account.create({
      data: { account_type_id: savingsType.id, name: "연금저축A" },
    });
    const irpAcc = await prisma.account.create({
      data: { account_type_id: irpType.id, name: "IRP계좌A" },
    });
    const productiveIsaAcc = await prisma.account.create({
      data: { account_type_id: productiveIsaType.id, name: "생산적금융ISA" },
    });

    await prisma.accountYearlyLimit.createMany({
      data: [
        { account_id: savingsAcc.id, year: YEAR, contribution_limit: 6_000_000, contributed_amount: 6_000_000 },
        { account_id: irpAcc.id, year: YEAR, contribution_limit: 9_000_000, contributed_amount: 3_000_000 },
        { account_id: productiveIsaAcc.id, year: YEAR, contribution_limit: 20_000_000, contributed_amount: 10_000_000 },
      ],
    });

    const res = await getSimulation(
      new NextRequest(
        `http://localhost:4000/api/v1/tax/saving-simulation?year=${YEAR}&is_youth=true`,
      ),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      is_youth: boolean;
      pension_savings_contributed_so_far: string;
      irp_contributed_so_far: string;
      productive_isa_contributed_so_far: string;
      pension: {
        credit: string;
        savings: { eligible: string; credit_rate: number; credit: string };
        irp: { eligible: string; credit_rate: number; credit: string };
      };
      productive_isa: {
        eligible: boolean;
        deduction: string;
        saving: string | null;
      };
      total_saving: string | null;
    };

    expect(body.is_youth).toBe(true);
    expect(Number(body.pension_savings_contributed_so_far)).toBe(6_000_000);
    expect(Number(body.irp_contributed_so_far)).toBe(3_000_000);
    expect(Number(body.productive_isa_contributed_so_far)).toBe(10_000_000);

    // 총급여 6,000만 청년: 연금저축 600만×13.2%(792,000) + IRP 300만×16.5%(495,000) = 1,287,000
    expect(body.pension.savings.credit_rate).toBe(0.132);
    expect(body.pension.irp.credit_rate).toBe(0.165);
    expect(Number(body.pension.credit)).toBe(1_287_000);

    // 생산적금융 ISA 1,000만×10%=100만 × 한계세율 16.5% = 165,000
    expect(body.productive_isa.eligible).toBe(true);
    expect(Number(body.productive_isa.deduction)).toBe(1_000_000);
    expect(Number(body.productive_isa.saving)).toBe(165_000);
    expect(Number(body.total_saving)).toBe(1_452_000);

    // 연말 체크리스트에서도 PRODUCTIVE_ISA 한도가 ISA 잔여로 집계되는지 확인
    const checklist = await getYearEndChecklist(prisma, { year: YEAR, month: 11 });
    expect(checklist.isaLimit.toFixed()).toBe("20000000");
    expect(checklist.isaContributed.toFixed()).toBe("10000000");
  });
});
