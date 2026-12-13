import type { NextRequest } from "next/server";

import { serializeLiabilityInstallment } from "@/lib/api/serializers";
import { handleRouteError, jsonOk, parseJsonBody } from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { ServiceError } from "@/lib/service-error";
import { createLiabilityInstallment } from "@/lib/services/liability-installments";
import { liabilityInstallmentCreateSchema } from "@/lib/validations/liability";

type RouteContext = { params: Promise<{ liabilityId: string }> };

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    const { liabilityId: idRaw } = await context.params;
    const liabilityId = Number.parseInt(idRaw, 10);

    const liability = await prisma.liability.findUnique({ where: { id: liabilityId } });
    if (!liability) {
      throw new ServiceError(404, "부채를 찾을 수 없습니다.");
    }

    const installments = await prisma.liabilityInstallment.findMany({
      where: { liability_id: liabilityId, is_active: true },
      orderBy: [{ remaining_months: "asc" }, { id: "asc" }],
    });

    return jsonOk(installments.map(serializeLiabilityInstallment));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { liabilityId: idRaw } = await context.params;
    const liabilityId = Number.parseInt(idRaw, 10);
    const payload = parseJsonBody(liabilityInstallmentCreateSchema, await request.json());

    const created = await createLiabilityInstallment(liabilityId, payload);
    return jsonOk(serializeLiabilityInstallment(created), { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
