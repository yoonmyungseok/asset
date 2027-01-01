import type { NextRequest } from "next/server";

import {
  handleRouteError,
  jsonOk,
  parseQueryInt,
  parseRequiredQueryInt,
} from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { ServiceError } from "@/lib/service-error";
import { getTaxSavingSimulation } from "@/lib/services/tax-saving-simulator";
import { taxSavingSimulationQuerySchema } from "@/lib/validations/tax";

function parseQueryBoolean(value: string | null, name: string): boolean | undefined {
  if (value == null || value.trim() === "") {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") {
    return true;
  }
  if (normalized === "false" || normalized === "0") {
    return false;
  }
  throw new ServiceError(422, `${name} 값은 true 또는 false여야 합니다.`);
}

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const query = taxSavingSimulationQuerySchema.parse({
      year: parseRequiredQueryInt(params.get("year"), "year"),
      pension_contribution: parseQueryInt(params.get("pension_contribution")),
      pension_savings_contribution: parseQueryInt(
        params.get("pension_savings_contribution"),
      ),
      irp_contribution: parseQueryInt(params.get("irp_contribution")),
      isa_conversion_amount: parseQueryInt(params.get("isa_conversion_amount")),
      productive_isa_contribution: parseQueryInt(
        params.get("productive_isa_contribution"),
      ),
      is_youth: parseQueryBoolean(params.get("is_youth"), "is_youth"),
    });
    const result = await getTaxSavingSimulation(prisma, {
      year: query.year,
      pensionContribution:
        query.pension_contribution == null ? null : query.pension_contribution,
      pensionSavingsContribution:
        query.pension_savings_contribution == null
          ? null
          : query.pension_savings_contribution,
      irpContribution:
        query.irp_contribution == null ? null : query.irp_contribution,
      isaConversionAmount:
        query.isa_conversion_amount == null
          ? null
          : query.isa_conversion_amount,
      productiveIsaContribution:
        query.productive_isa_contribution == null
          ? null
          : query.productive_isa_contribution,
      isYouth: query.is_youth ?? false,
    });
    return jsonOk({
      year: result.year,
      total_salary: result.totalSalary,
      is_youth: result.isYouth,
      pension_contributed_so_far: result.pensionContributedSoFar,
      pension_savings_contributed_so_far: result.pensionSavingsContributedSoFar,
      irp_contributed_so_far: result.irpContributedSoFar,
      productive_isa_contributed_so_far: result.productiveIsaContributedSoFar,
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
        savings: {
          contribution: result.pension.savings.contribution,
          limit: result.pension.savings.limit,
          eligible: result.pension.savings.eligible,
          credit_rate: result.pension.savings.creditRate,
          credit: result.pension.savings.credit,
        },
        irp: {
          contribution: result.pension.irp.contribution,
          eligible: result.pension.irp.eligible,
          credit_rate: result.pension.irp.creditRate,
          credit_rate_label: result.pension.irp.creditRateLabel,
          credit: result.pension.irp.credit,
        },
      },
      productive_isa: {
        contribution: result.productiveIsa.contribution,
        eligible: result.productiveIsa.eligible,
        deduction_limit: result.productiveIsa.deductionLimit,
        deduction: result.productiveIsa.deduction,
        marginal_rate: result.productiveIsa.marginalRate,
        saving: result.productiveIsa.saving,
        ineligible_reason: result.productiveIsa.ineligibleReason,
      },
      total_saving: result.totalSaving,
      warnings: result.warnings,
      assumptions: result.assumptions,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
