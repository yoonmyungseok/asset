import type { NextRequest } from "next/server";

import { serializeLiabilityInstallment } from "@/lib/api/serializers";
import { handleRouteError, jsonOk } from "@/lib/api/route-utils";
import { payLiabilityInstallment } from "@/lib/services/liability-installments";

type RouteContext = { params: Promise<{ liabilityId: string; installmentId: string }> };

export async function POST(_request: NextRequest, context: RouteContext) {
  try {
    const { liabilityId: liabilityIdRaw, installmentId: installmentIdRaw } = await context.params;
    const liabilityId = Number.parseInt(liabilityIdRaw, 10);
    const installmentId = Number.parseInt(installmentIdRaw, 10);

    const updated = await payLiabilityInstallment(liabilityId, installmentId);
    return jsonOk(serializeLiabilityInstallment(updated));
  } catch (error) {
    return handleRouteError(error);
  }
}
