import type { NextRequest } from "next/server";

import { handleRouteError, jsonOk, parseJsonBody } from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { ServiceError } from "@/lib/service-error";
import {
  deleteTargetAllocation,
  updateTargetAllocation,
} from "@/lib/services/target-allocations";
import { targetAllocationUpdateSchema } from "@/lib/validations/allocation";
import { serializeTargetAllocation } from "@/lib/api/serializers";

type RouteContext = { params: Promise<{ allocationId: string }> };

function parseAllocationId(idRaw: string) {
  const allocationId = Number.parseInt(idRaw, 10);
  if (Number.isNaN(allocationId)) {
    throw new ServiceError(422, "목표 비중 ID가 올바르지 않습니다.");
  }
  return allocationId;
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const { allocationId: idRaw } = await context.params;
    const payload = parseJsonBody(targetAllocationUpdateSchema, await request.json());
    const row = await updateTargetAllocation(prisma, parseAllocationId(idRaw), {
      target_weight_percent: payload.target_weight_percent,
      tolerance_band_percent: payload.tolerance_band_percent,
    });
    return jsonOk(serializeTargetAllocation(row));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    const { allocationId: idRaw } = await context.params;
    await deleteTargetAllocation(prisma, parseAllocationId(idRaw));
    return new Response(null, { status: 204 });
  } catch (error) {
    return handleRouteError(error);
  }
}
