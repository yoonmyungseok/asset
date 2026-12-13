import type { NextRequest } from "next/server";

import { serializeCardBenefit } from "@/lib/api/serializers";
import { handleRouteError, jsonOk, parseJsonBody } from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { ServiceError } from "@/lib/service-error";
import { createCardBenefit, listCardBenefits } from "@/lib/services/card-benefits";
import { cardBenefitCreateSchema } from "@/lib/validations/card";

type RouteContext = { params: Promise<{ cardId: string }> };

function parseCardId(raw: string): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new ServiceError(400, "유효하지 않은 카드 ID입니다.");
  }
  return parsed;
}

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    const { cardId: cardIdRaw } = await context.params;
    const cardId = parseCardId(cardIdRaw);
    const benefits = await listCardBenefits(prisma, cardId);
    return jsonOk(benefits.map(serializeCardBenefit));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { cardId: cardIdRaw } = await context.params;
    const cardId = parseCardId(cardIdRaw);
    const payload = parseJsonBody(cardBenefitCreateSchema, await request.json());
    const benefit = await createCardBenefit(prisma, cardId, payload);
    return jsonOk(serializeCardBenefit(benefit), { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
