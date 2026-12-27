import type { NextRequest } from "next/server";

import {
  handleRouteError,
  jsonOk,
  parseQueryInt,
  parseRequiredQueryInt,
} from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { getYearEndChecklist } from "@/lib/services/year-end-checklist";
import { yearEndChecklistQuerySchema } from "@/lib/validations/tax";

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const query = yearEndChecklistQuerySchema.parse({
      year: parseRequiredQueryInt(params.get("year"), "year"),
      month: parseQueryInt(params.get("month")),
    });
    const result = await getYearEndChecklist(prisma, {
      year: query.year,
      month: query.month ?? null,
    });
    return jsonOk({
      year: result.year,
      month: result.month,
      visible: result.visible,
      pension_limit: result.pensionLimit,
      pension_contributed: result.pensionContributed,
      isa_limit: result.isaLimit,
      isa_contributed: result.isaContributed,
      items: result.items.map((item) => ({
        code: item.code,
        severity: item.severity,
        title: item.title,
        detail: item.detail,
        remaining: item.remaining,
        action_href: item.actionHref,
      })),
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
