import type { NextRequest } from "next/server";

import { serializeCardBenefit } from "@/lib/api/serializers";
import { handleRouteError, jsonOk, parseJsonBody } from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { ServiceError } from "@/lib/service-error";
import { deleteCardBenefit, updateCardBenefit } from "@/lib/services/card-benefits";
import { cardBenefitUpdateSchema } from "@/lib/validations/card";

type RouteContext = { params: Promise<{ cardId: string; benefitId: string }> };

function parsePositiveInt(raw: string, label: string): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new ServiceError(400, `유효하지 않은 ${label}입니다.`);
  }
  return parsed;
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const { cardId: cardIdRaw, benefitId: benefitIdRaw } = await context.params;
    const cardId = parsePositiveInt(cardIdRaw, "카드 ID");
    const benefitId = parsePositiveInt(benefitIdRaw, "혜택 ID");
    const payload = parseJsonBody(cardBenefitUpdateSchema, await request.json());
    const updated = await updateCardBenefit(prisma, cardId, benefitId, payload);
    return jsonOk(serializeCardBenefit(updated));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    const { cardId: cardIdRaw, benefitId: benefitIdRaw } = await context.params;
    const cardId = parsePositiveInt(cardIdRaw, "카드 ID");
    const benefitId = parsePositiveInt(benefitIdRaw, "혜택 ID");
    await deleteCardBenefit(prisma, cardId, benefitId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return handleRouteError(error);
  }
}
