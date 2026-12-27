import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { GET as getChecklist } from "@/app/api/v1/year-end-checklist/route";
import { prisma } from "@/lib/db";

import { runTaxCardSeed } from "../../prisma/seed";

const YEAR = 2027;

async function seedYearlyLimit(
  typeCode: string,
  typeName: string,
  category: string,
  accountName: string,
  limit: number,
  contributed: number,
) {
  const accountType = await prisma.accountType.upsert({
    where: { code: typeCode },
    update: {},
    create: {
      code: typeCode,
      name: typeName,
      category,
      supports_holdings: true,
      supports_contribution_limit: true,
      sort_order: 10,
    },
  });
  const account = await prisma.account.create({
    data: { account_type_id: accountType.id, name: accountName },
  });
  await prisma.accountYearlyLimit.create({
    data: { account_id: account.id, year: YEAR, contribution_limit: limit, contributed_amount: contributed },
  });
}

describe("year-end checklist API", () => {
  it("10~12월에는 연금·ISA·카드 3항목을 반환한다", async () => {
    await runTaxCardSeed(prisma);
    await prisma.taxCardRuleYear.update({
      where: { year: YEAR },
      data: { total_salary: 50_000_000 },
    });
    await seedYearlyLimit("PENSION_SAVINGS", "연금저축", "pension", "테스트연금", 6_000_000, 2_000_000);
    await seedYearlyLimit("ISA", "ISA", "investment", "테스트ISA", 20_000_000, 5_000_000);

    const res = await getChecklist(
      new NextRequest(`http://localhost:4000/api/v1/year-end-checklist?year=${YEAR}&month=11`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      year: number;
      month: number;
      visible: boolean;
      pension_limit: string;
      pension_contributed: string;
      isa_limit: string;
      isa_contributed: string;
      items: { code: string; severity: string; remaining: string | null; action_href: string }[];
    };

    expect(body.year).toBe(YEAR);
    expect(body.month).toBe(11);
    expect(body.visible).toBe(true);
    expect(Number(body.pension_limit)).toBe(6_000_000);
    expect(Number(body.pension_contributed)).toBe(2_000_000);
    expect(Number(body.isa_limit)).toBe(20_000_000);
    const codes = body.items.map((item) => item.code);
    expect(codes).toContain("PENSION_REMAINING");
    expect(codes).toContain("ISA_REMAINING");
    // 거래 0건이라 시작선 미도달
    expect(codes).toContain("CARD_THRESHOLD");
    for (const item of body.items) {
      expect(item.action_href).toMatch(/^\/(investment|ledger\/tax-card)$/);
    }
  });

  it("1~9월에는 빈 목록을 반환한다", async () => {
    await runTaxCardSeed(prisma);

    const res = await getChecklist(
      new NextRequest(`http://localhost:4000/api/v1/year-end-checklist?year=${YEAR}&month=6`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { visible: boolean; items: unknown[] };
    expect(body.visible).toBe(false);
    expect(body.items).toHaveLength(0);
  });

  it("기준표가 없으면 404를 반환한다", async () => {
    const res = await getChecklist(
      new NextRequest("http://localhost:4000/api/v1/year-end-checklist?year=2030&month=11"),
    );
    expect(res.status).toBe(404);
  });

  it("범위 밖 월은 422로 거부한다", async () => {
    const res = await getChecklist(
      new NextRequest(`http://localhost:4000/api/v1/year-end-checklist?year=${YEAR}&month=13`),
    );
    expect(res.status).toBe(422);
  });
});
