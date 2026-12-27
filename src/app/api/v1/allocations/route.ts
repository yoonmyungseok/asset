import type { NextRequest } from "next/server";

import { handleRouteError, jsonOk, parseJsonBody } from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import {
  getTargetAllocationSummary,
  summarizeTargetAllocations,
  upsertTargetAllocation,
} from "@/lib/services/target-allocations";
import { targetAllocationUpsertSchema } from "@/lib/validations/allocation";
import { serializeTargetAllocation } from "@/lib/api/serializers";

export async function GET() {
  try {
    const summary = await getTargetAllocationSummary(prisma);
    const resolved = summary ?? summarizeTargetAllocations([]);
    return jsonOk({
      items: resolved.items.map((item) => ({
        id: item.id,
        account_id: item.account_id,
        account_name: item.account_name,
        target_weight_percent: item.target_weight_percent,
        tolerance_band_percent: item.tolerance_band_percent,
      })),
      total_weight_percent: resolved.total_weight_percent,
      is_balanced: resolved.is_balanced,
      unbalanced_by: resolved.unbalanced_by,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const payload = parseJsonBody(targetAllocationUpsertSchema, await request.json());
    const { row } = await upsertTargetAllocation(prisma, {
      account_id: payload.account_id,
      target_weight_percent: payload.target_weight_percent,
      tolerance_band_percent: payload.tolerance_band_percent,
    });
    return jsonOk(serializeTargetAllocation(row));
  } catch (error) {
    return handleRouteError(error);
  }
}
