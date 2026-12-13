import type { NextRequest } from "next/server";
import { z } from "zod";

import { handleRouteError, jsonOk, parseJsonBody } from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { seedCardBenefits } from "@/lib/services/card-benefits";

const seedRequestSchema = z
  .object({
    card_id: z.number().int().positive().optional(),
    overwrite: z.boolean().optional(),
  })
  .optional();

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const body = rawBody.trim() ? parseJsonBody(seedRequestSchema, JSON.parse(rawBody)) : undefined;
    const result = await seedCardBenefits(prisma, {
      cardId: body?.card_id,
      overwrite: body?.overwrite,
    });
    return jsonOk(result);
  } catch (error) {
    return handleRouteError(error);
  }
}
