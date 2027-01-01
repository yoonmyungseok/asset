import type { NextRequest } from "next/server";

import {
  handleRouteError,
  jsonOk,
  parseJsonBody,
  parseRequiredQueryInt,
} from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { ServiceError } from "@/lib/service-error";
import {
  getMonthlyBudgetPerformance,
  getMonthlyBudgetPerformanceByBasis,
  toBudgetResponseItem,
  upsertBudget,
} from "@/lib/services/budgets";
import { parseExpenseBasis } from "@/lib/services/ledger-comparison";
import { budgetUpsertSchema } from "@/lib/validations/budget";

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const year = parseRequiredQueryInt(params.get("year"), "year");
    const month = parseRequiredQueryInt(params.get("month"), "month");
    if (month < 1 || month > 12) {
      throw new ServiceError(422, "month는 1 이상 12 이하여야 합니다.");
    }
    const basis = parseExpenseBasis(params.get("basis"));
    const result = await getMonthlyBudgetPerformanceByBasis(prisma, year, month, basis);
    return jsonOk({
      year,
      month,
      basis: result.basis,
      unallocated_reimbursement_offset: result.unallocated_reimbursement_offset,
      items: result.items,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const payload = parseJsonBody(budgetUpsertSchema, await request.json());
    const { row } = await upsertBudget(prisma, payload);
    const items = await getMonthlyBudgetPerformance(prisma, row.year, row.month);
    return jsonOk(toBudgetResponseItem(row, items.find((entry) => entry.id === row.id)));
  } catch (error) {
    return handleRouteError(error);
  }
}
