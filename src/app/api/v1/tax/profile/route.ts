import type { NextRequest } from "next/server";

import {
  handleRouteError,
  jsonOk,
  parseJsonBody,
} from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { updateTaxProfile } from "@/lib/services/tax-card-tracker";
import { taxProfileUpdateSchema } from "@/lib/validations/tax";

export async function PUT(request: NextRequest) {
  try {
    const body = parseJsonBody(
      taxProfileUpdateSchema,
      await request.json(),
    );
    return jsonOk(await updateTaxProfile(prisma, body.year, body.total_salary));
  } catch (error) {
    return handleRouteError(error);
  }
}
