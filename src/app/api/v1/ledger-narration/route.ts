import type { NextRequest } from "next/server";

import { SanitizeViolationError } from "@/lib/ai/sanitize";
import { handleRouteError, jsonOk, parseJsonBody } from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { toDecimal } from "@/lib/decimal";
import { ServiceError } from "@/lib/service-error";
import { getMonthlyDeficitResponse } from "@/lib/services/deficit-response";
import { aggregateMonthExpenseBreakdown } from "@/lib/services/ledger-comparison";
import {
  narrateRuleSummary,
  toNarrationRuleSummary,
} from "@/lib/services/ledger-narration";
import { getMonthlySurplusAllocation } from "@/lib/services/surplus-allocation";
import {
  applySqliteDateRange,
  monthSqliteDateBounds,
} from "@/lib/sqlite-date-filter";
import { narrationRequestSchema } from "@/lib/validations/ledger";

export async function POST(request: NextRequest) {
  try {
    const payload = parseJsonBody(narrationRequestSchema, await request.json());
    const { from, to } = monthSqliteDateBounds(payload.year, payload.month);

    const monthIncomeAgg = await prisma.ledgerTransaction.aggregate({
      where: await applySqliteDateRange({ type: "income" }, "ledger_transactions", from, to),
      _sum: { amount: true },
    });
    const incomeTotal = toDecimal(monthIncomeAgg._sum.amount);
    const expenseBreakdown = await aggregateMonthExpenseBreakdown(
      prisma,
      payload.year,
      payload.month,
    );

    const [surplus, deficit] = await Promise.all([
      getMonthlySurplusAllocation(
        prisma,
        payload.year,
        payload.month,
        incomeTotal,
        expenseBreakdown.net_expense,
      ),
      getMonthlyDeficitResponse(
        prisma,
        payload.year,
        payload.month,
        incomeTotal,
        expenseBreakdown.net_expense,
      ),
    ]);

    const summary = toNarrationRuleSummary(payload.year, payload.month, surplus, deficit);
    const narration = await narrateRuleSummary(summary, {
      provider: payload.provider,
    });

    return jsonOk({
      year: payload.year,
      month: payload.month,
      text: narration.text,
      source: narration.source,
      ...(narration.model ? { model: narration.model } : {}),
    });
  } catch (error) {
    if (error instanceof SanitizeViolationError) {
      return handleRouteError(new ServiceError(422, error.message));
    }
    return handleRouteError(error);
  }
}
