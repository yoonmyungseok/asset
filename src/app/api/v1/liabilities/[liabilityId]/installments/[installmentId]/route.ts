import type { NextRequest } from "next/server";

import { serializeLiabilityInstallment } from "@/lib/api/serializers";
import { handleRouteError, jsonOk, parseJsonBody } from "@/lib/api/route-utils";
import {
  deleteLiabilityInstallment,
  updateLiabilityInstallment,
} from "@/lib/services/liability-installments";
import { liabilityInstallmentUpdateSchema } from "@/lib/validations/liability";

type RouteContext = { params: Promise<{ liabilityId: string; installmentId: string }> };

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const { liabilityId: liabilityIdRaw, installmentId: installmentIdRaw } = await context.params;
    const liabilityId = Number.parseInt(liabilityIdRaw, 10);
    const installmentId = Number.parseInt(installmentIdRaw, 10);
    const payload = parseJsonBody(liabilityInstallmentUpdateSchema, await request.json());

    const updated = await updateLiabilityInstallment(liabilityId, installmentId, payload);
    return jsonOk(serializeLiabilityInstallment(updated));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    const { liabilityId: liabilityIdRaw, installmentId: installmentIdRaw } = await context.params;
    const liabilityId = Number.parseInt(liabilityIdRaw, 10);
    const installmentId = Number.parseInt(installmentIdRaw, 10);

    await deleteLiabilityInstallment(liabilityId, installmentId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return handleRouteError(error);
  }
}
