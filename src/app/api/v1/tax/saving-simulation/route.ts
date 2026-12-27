import type { NextRequest } from "next/server";

import {
  handleRouteError,
  jsonOk,
  parseQueryInt,
  parseRequiredQueryInt,
} from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { getTaxSavingSimulation } from "@/lib/services/tax-saving-simulator";
import { taxSavingSimulationQuerySchema } from "@/lib/validations/tax";

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const query = taxSavingSimulationQuerySchema.parse({
      year: parseRequiredQueryInt(params.get("year"), "year"),
      pension_contribution: parseQueryInt(params.get("pension_contribution")),
      isa_conversion_amount: parseQueryInt(params.get("isa_conversion_amount")),
    });
    const result = await getTaxSavingSimulation(prisma, {
      year: query.year,
      pensionContribution:
        query.pension_contribution == null ? null : query.pension_contribution,
      isaConversionAmount:
        query.isa_conversion_amount == null
          ? null
          : query.isa_conversion_amount,
    });
    return jsonOk({
      year: result.year,
      total_salary: result.totalSalary,
      pension_contributed_so_far: result.pensionContributedSoFar,
      isa_conversion_applied: result.isaConversionApplied,
      card: {
        expected_deduction: result.card.expectedDeduction,
        marginal_rate: result.card.marginalRate,
        marginal_rate_label: result.card.marginalRateLabel,
        saving: result.card.saving,
      },
      pension: {
        contribution: result.pension.contribution,
        credit_rate: result.pension.creditRate,
        credit_rate_label: result.pension.creditRateLabel,
        eligible: result.pension.eligible,
        base_limit: result.pension.baseLimit,
        isa_bonus_limit: result.pension.isaBonusLimit,
        total_limit: result.pension.totalLimit,
        credit: result.pension.credit,
      },
      total_saving: result.totalSaving,
      warnings: result.warnings,
      assumptions: result.assumptions,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
