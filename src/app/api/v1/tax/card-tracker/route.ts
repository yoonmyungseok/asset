import type { NextRequest } from "next/server";

import {
  handleRouteError,
  jsonOk,
  parseRequiredQueryInt,
} from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { getTaxCardTracker } from "@/lib/services/tax-card-tracker";

export async function GET(request: NextRequest) {
  try {
    const year = parseRequiredQueryInt(
      request.nextUrl.searchParams.get("year"),
      "year",
    );
    return jsonOk(await getTaxCardTracker(prisma, year));
  } catch (error) {
    return handleRouteError(error);
  }
}
