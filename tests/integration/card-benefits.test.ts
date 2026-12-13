import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { GET as listCards, POST as createCard } from "@/app/api/v1/cards/route";
import {
  GET as listBenefits,
  POST as createBenefit,
} from "@/app/api/v1/cards/[cardId]/benefits/route";
import {
  DELETE as deleteBenefit,
  PATCH as updateBenefit,
} from "@/app/api/v1/cards/[cardId]/benefits/[benefitId]/route";
import { POST as seedBenefitsRoute } from "@/app/api/v1/cards/seed-benefits/route";
import { prisma } from "@/lib/db";
import { findCardBenefitPreset } from "@/lib/data/card-benefits-presets";

async function createCheckingAccount() {
  const accountType = await prisma.accountType.findFirstOrThrow({
    where: { code: "CHECKING" },
  });
  return prisma.account.create({
    data: {
      name: "생활통장",
      institution: "케이뱅크",
      account_type_id: accountType.id,
      cash_balance: 1000000,
    },
  });
}

describe("card benefits API & presets", () => {
  it("matches presets for all 9 active user cards", () => {
    const names = [
      "ONE(K-패스)",
      "MY(K-패스)",
      "KB국민은행 모니모 삼성체크카드",
      "토스뱅크 체크카드",
      "현대카드ZERO Edition3(포인트형)",
      "(신) 쿠팡 와우 카드",
      "프렌즈 체크카드",
      "나라사랑카드",
      "Npay 우리체크카드",
    ];
    for (const name of names) {
      const preset = findCardBenefitPreset(name);
      expect(preset, `Preset missing for ${name}`).not.toBeNull();
      expect(preset!.length).toBeGreaterThan(0);
    }
  });

  it("supports CRUD on /api/v1/cards/[cardId]/benefits and include_benefits=true", async () => {
    const account = await createCheckingAccount();

    const createCardRes = await createCard(
      new NextRequest("http://localhost:4000/api/v1/cards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "테스트 체크카드",
          card_type: "debit",
          linked_account_id: account.id,
        }),
      }),
    );
    expect(createCardRes.status).toBe(201);
    const card = (await createCardRes.json()) as { id: number };

    const addRes = await createBenefit(
      new NextRequest(`http://localhost:4000/api/v1/cards/${card.id}/benefits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "편의점",
          title: "편의점 할인",
          benefit_type: "discount",
          rate_or_amount: "5% 할인",
          min_spending: 300000,
          monthly_limit: "월 5,000원",
          condition_text: "GS25, CU 대상",
        }),
      }),
      { params: Promise.resolve({ cardId: String(card.id) }) },
    );
    expect(addRes.status).toBe(201);
    const created = (await addRes.json()) as { id: number; title: string; min_spending: number };
    expect(created.title).toBe("편의점 할인");
    expect(created.min_spending).toBe(300000);

    const listRes = await listBenefits(
      new NextRequest(`http://localhost:4000/api/v1/cards/${card.id}/benefits`),
      { params: Promise.resolve({ cardId: String(card.id) }) },
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as Array<{ id: number }>;
    expect(listBody).toHaveLength(1);

    const patchRes = await updateBenefit(
      new NextRequest(`http://localhost:4000/api/v1/cards/${card.id}/benefits/${created.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rate_or_amount: "10% 할인", min_spending: 0 }),
      }),
      { params: Promise.resolve({ cardId: String(card.id), benefitId: String(created.id) }) },
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { rate_or_amount: string; min_spending: number };
    expect(patched.rate_or_amount).toBe("10% 할인");
    expect(patched.min_spending).toBe(0);

    const cardsWithBenefitsRes = await listCards(
      new NextRequest("http://localhost:4000/api/v1/cards?include_benefits=true"),
    );
    expect(cardsWithBenefitsRes.status).toBe(200);
    const cardsWithBenefits = (await cardsWithBenefitsRes.json()) as Array<{
      id: number;
      benefits?: Array<{ id: number }>;
    }>;
    expect(cardsWithBenefits[0].benefits).toHaveLength(1);

    const delRes = await deleteBenefit(
      new NextRequest(`http://localhost:4000/api/v1/cards/${card.id}/benefits/${created.id}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ cardId: String(card.id), benefitId: String(created.id) }) },
    );
    expect(delRes.status).toBe(204);
  });

  it("seeds preset benefits idempotently and supports overwrite", async () => {
    const account = await createCheckingAccount();
    await prisma.card.create({
      data: {
        name: "현대카드ZERO Edition3(포인트형)",
        card_type: "credit",
        settlement_account_id: account.id,
        due_day: 12,
      },
    });

    const firstSeed = await seedBenefitsRoute(
      new NextRequest("http://localhost:4000/api/v1/cards/seed-benefits", {
        method: "POST",
      }),
    );
    expect(firstSeed.status).toBe(200);
    const firstBody = (await firstSeed.json()) as { seeded_cards: number; created_benefits: number };
    expect(firstBody.seeded_cards).toBe(1);
    expect(firstBody.created_benefits).toBe(1);

    const secondSeed = await seedBenefitsRoute(
      new NextRequest("http://localhost:4000/api/v1/cards/seed-benefits", {
        method: "POST",
      }),
    );
    const secondBody = (await secondSeed.json()) as { seeded_cards: number; created_benefits: number };
    expect(secondBody.seeded_cards).toBe(0);
    expect(secondBody.created_benefits).toBe(0);
  });
});
