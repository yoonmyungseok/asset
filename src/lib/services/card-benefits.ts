import type { CardBenefit, PrismaClient } from "@/generated/prisma/client";

import { findCardBenefitPreset } from "@/lib/data/card-benefits-presets";
import { ServiceError } from "@/lib/service-error";

type DbClient = Pick<PrismaClient, "card" | "cardBenefit" | "$transaction">;

export interface CardBenefitCreateInput {
  category: string;
  title: string;
  benefit_type?: "discount" | "cashback" | "point" | "other";
  rate_or_amount: string;
  monthly_limit?: string | null;
  min_spending?: number | null;
  condition_text?: string | null;
  is_active?: boolean;
  sort_order?: number;
}

export type CardBenefitUpdateInput = Partial<CardBenefitCreateInput>;

async function ensureCardExists(db: DbClient, cardId: number): Promise<void> {
  const card = await db.card.findUnique({
    where: { id: cardId },
    select: { id: true },
  });
  if (!card) {
    throw new ServiceError(404, "카드를 찾을 수 없습니다.");
  }
}

export async function listCardBenefits(db: DbClient, cardId: number): Promise<CardBenefit[]> {
  await ensureCardExists(db, cardId);
  return db.cardBenefit.findMany({
    where: { card_id: cardId },
    orderBy: [{ sort_order: "asc" }, { id: "asc" }],
  });
}

export async function createCardBenefit(
  db: DbClient,
  cardId: number,
  input: CardBenefitCreateInput,
): Promise<CardBenefit> {
  await ensureCardExists(db, cardId);
  const existingCount = await db.cardBenefit.count({ where: { card_id: cardId } });

  return db.cardBenefit.create({
    data: {
      card_id: cardId,
      category: input.category,
      title: input.title,
      benefit_type: input.benefit_type ?? "discount",
      rate_or_amount: input.rate_or_amount,
      monthly_limit: input.monthly_limit ?? null,
      min_spending: input.min_spending ?? null,
      condition_text: input.condition_text ?? null,
      is_active: input.is_active ?? true,
      sort_order: input.sort_order ?? existingCount,
    },
  });
}

export async function updateCardBenefit(
  db: DbClient,
  cardId: number,
  benefitId: number,
  input: CardBenefitUpdateInput,
): Promise<CardBenefit> {
  const existing = await db.cardBenefit.findFirst({
    where: { id: benefitId, card_id: cardId },
  });
  if (!existing) {
    throw new ServiceError(404, "카드 혜택을 찾을 수 없습니다.");
  }

  return db.cardBenefit.update({
    where: { id: benefitId },
    data: {
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.benefit_type !== undefined ? { benefit_type: input.benefit_type } : {}),
      ...(input.rate_or_amount !== undefined ? { rate_or_amount: input.rate_or_amount } : {}),
      ...(input.monthly_limit !== undefined ? { monthly_limit: input.monthly_limit } : {}),
      ...(input.min_spending !== undefined ? { min_spending: input.min_spending } : {}),
      ...(input.condition_text !== undefined ? { condition_text: input.condition_text } : {}),
      ...(input.is_active !== undefined ? { is_active: input.is_active } : {}),
      ...(input.sort_order !== undefined ? { sort_order: input.sort_order } : {}),
    },
  });
}

export async function deleteCardBenefit(
  db: DbClient,
  cardId: number,
  benefitId: number,
): Promise<void> {
  const existing = await db.cardBenefit.findFirst({
    where: { id: benefitId, card_id: cardId },
  });
  if (!existing) {
    throw new ServiceError(404, "카드 혜택을 찾을 수 없습니다.");
  }

  await db.cardBenefit.delete({ where: { id: benefitId } });
}

export async function seedCardBenefits(
  db: DbClient,
  options: { cardId?: number; overwrite?: boolean } = {},
): Promise<{ seeded_cards: number; created_benefits: number }> {
  const cards = await db.card.findMany({
    where: options.cardId != null ? { id: options.cardId } : { is_active: true },
    include: { benefits: { select: { id: true } } },
    orderBy: { id: "asc" },
  });

  if (options.cardId != null && cards.length === 0) {
    throw new ServiceError(404, "카드를 찾을 수 없습니다.");
  }

  let seededCards = 0;
  let createdBenefits = 0;

  await db.$transaction(async (tx) => {
    for (const card of cards) {
      const preset = findCardBenefitPreset(card.name);
      if (!preset || preset.length === 0) continue;

      if (card.benefits.length > 0 && !options.overwrite) {
        continue;
      }

      if (card.benefits.length > 0 && options.overwrite) {
        await tx.cardBenefit.deleteMany({ where: { card_id: card.id } });
      }

      for (let i = 0; i < preset.length; i += 1) {
        const item = preset[i];
        await tx.cardBenefit.create({
          data: {
            card_id: card.id,
            category: item.category,
            title: item.title,
            benefit_type: item.benefit_type,
            rate_or_amount: item.rate_or_amount,
            monthly_limit: item.monthly_limit,
            min_spending: item.min_spending,
            condition_text: item.condition_text,
            is_active: true,
            sort_order: i,
          },
        });
        createdBenefits += 1;
      }
      seededCards += 1;
    }
  });

  return { seeded_cards: seededCards, created_benefits: createdBenefits };
}
