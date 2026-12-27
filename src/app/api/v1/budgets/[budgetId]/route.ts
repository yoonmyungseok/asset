import type { NextRequest } from "next/server";

import { handleRouteError, jsonOk, parseJsonBody } from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { ServiceError } from "@/lib/service-error";
import {
  deleteBudget,
  getMonthlyBudgetPerformance,
  toBudgetResponseItem,
  updateBudget,
} from "@/lib/services/budgets";
import { budgetUpdateSchema } from "@/lib/validations/budget";

type RouteContext = { params: Promise<{ budgetId: string }> };

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const { budgetId: idRaw } = await context.params;
    const budgetId = Number.parseInt(idRaw, 10);
    if (Number.isNaN(budgetId)) {
      throw new ServiceError(422, "예산 ID가 올바르지 않습니다.");
    }
    const payload = parseJsonBody(budgetUpdateSchema, await request.json());
    const row = await updateBudget(prisma, budgetId, payload.amount);
    const items = await getMonthlyBudgetPerformance(prisma, row.year, row.month);
    return jsonOk(toBudgetResponseItem(row, items.find((entry) => entry.id === row.id)));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    const { budgetId: idRaw } = await context.params;
    const budgetId = Number.parseInt(idRaw, 10);
    if (Number.isNaN(budgetId)) {
      throw new ServiceError(422, "예산 ID가 올바르지 않습니다.");
    }
    await deleteBudget(prisma, budgetId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return handleRouteError(error);
  }
}
