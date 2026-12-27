import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { GET as getTracker } from "@/app/api/v1/tax/card-tracker/route";
import { PUT as updateProfile } from "@/app/api/v1/tax/profile/route";
import { prisma } from "@/lib/db";

import { runTaxCardSeed } from "../../prisma/seed";

const YEAR = 2027;

async function findOrCreateCategory(name: string) {
  const existing = await prisma.category.findFirst({ where: { name } });
  if (existing) {
    return existing;
  }
  return prisma.category.create({
    data: { name, type: "expense", sort_order: 0, is_active: true },
  });
}

async function seedLedger() {
  await runTaxCardSeed(prisma);

  // 기본 시드(외식·대중교통·카드 결제수단)가 있으면 재사용한다.
  const food = await findOrCreateCategory("외식");
  const transit = await findOrCreateCategory("대중교통");
  const move = await findOrCreateCategory("이체");
  const payMethod = await prisma.paymentMethod.upsert({
    where: { name: "카드" },
    update: {},
    create: { name: "카드" },
  });
  const credit = await prisma.card.create({
    data: { name: "테스트신용", card_type: "credit" },
  });
  const debit = await prisma.card.create({
    data: { name: "테스트체크", card_type: "debit" },
  });

  const tx = (
    date: string,
    type: string,
    amount: number,
    categoryId: number,
    cardId: number | null,
  ) =>
    prisma.ledgerTransaction.create({
      data: {
        transaction_date: new Date(date),
        type,
        amount,
        category_id: categoryId,
        payment_method_id: payMethod.id,
        card_id: cardId,
      },
    });

  // 신용 1,000만원 → CREDIT, 체크 500만원 → DEBIT_CASH,
  // 대중교통 200만원 → TRANSIT(카드보다 우선), 내부이체 → 제외, 수입 → 무시
  await tx(`${YEAR}-03-15T00:00:00.000Z`, "expense", 10_000_000, food.id, credit.id);
  await tx(`${YEAR}-06-20T00:00:00.000Z`, "expense", 5_000_000, food.id, debit.id);
  await tx(`${YEAR}-06-21T00:00:00.000Z`, "expense", 2_000_000, transit.id, credit.id);
  await tx(`${YEAR}-07-01T00:00:00.000Z`, "transfer", 3_000_000, move.id, credit.id);
  await tx(`${YEAR}-07-02T00:00:00.000Z`, "income", 9_000_000, move.id, null);

  await prisma.taxCardRuleYear.update({
    where: { year: YEAR },
    data: { total_salary: 50_000_000 },
  });
}

describe("tax card tracker API", () => {
  it("시작선·유형별 공제액을 계산한다", async () => {
    await seedLedger();

    const res = await getTracker(
      new NextRequest(`http://localhost:4000/api/v1/tax/card-tracker?year=${YEAR}`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      threshold: string;
      eligible_total: string;
      unmapped_total: string;
      over_threshold: string;
      progress_rate: string;
      base_limit: number;
      raw_deduction: string;
      expected_deduction: string;
      by_code: { code: string; amount: string; deduction: string }[];
      monthly: { month: number; eligible: string }[];
    };

    // 대상 1,700만원, 시작선 1,250만원, 초과 450만원
    expect(Number(body.threshold)).toBe(12_500_000);
    expect(Number(body.eligible_total)).toBe(17_000_000);
    expect(Number(body.over_threshold)).toBe(4_500_000);
    expect(Number(body.progress_rate)).toBeCloseTo(1.36, 5);
    expect(Number(body.unmapped_total)).toBe(0);

    // 초과분 비례배분: CREDIT 450만×10/17×15% = 397,058
    const byCode = new Map(body.by_code.map((row) => [row.code, row]));
    expect(Number(byCode.get("CREDIT")!.amount)).toBe(10_000_000);
    expect(Number(byCode.get("CREDIT")!.deduction)).toBe(397058);
    expect(Number(byCode.get("DEBIT_CASH")!.deduction)).toBe(397058);
    expect(Number(byCode.get("TRANSIT")!.deduction)).toBe(211764);

    // 합계 1,005,880 < 한도(300만+300만)라 전액 인정
    expect(Number(body.raw_deduction)).toBe(1005880);
    expect(Number(body.expected_deduction)).toBe(1005880);
    expect(body.base_limit).toBe(3000000);

    const byMonth = new Map(body.monthly.map((row) => [row.month, Number(row.eligible)]));
    expect(byMonth.get(3)).toBe(10_000_000);
    expect(byMonth.get(6)).toBe(7_000_000);
    expect(byMonth.get(1)).toBe(0);
  });

  it("기준표가 없으면 404를 반환한다", async () => {
    const res = await getTracker(
      new NextRequest("http://localhost:4000/api/v1/tax/card-tracker?year=2030"),
    );
    expect(res.status).toBe(404);
  });

  it("총급여를 저장하고 음수는 422로 거부한다", async () => {
    await runTaxCardSeed(prisma);

    const ok = await updateProfile(
      new NextRequest("http://localhost:4000/api/v1/tax/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year: YEAR, total_salary: 50_000_000 }),
      }),
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ year: YEAR, total_salary: 50_000_000 });

    const bad = await updateProfile(
      new NextRequest("http://localhost:4000/api/v1/tax/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year: YEAR, total_salary: -1 }),
      }),
    );
    expect(bad.status).toBe(422);
  });
});
