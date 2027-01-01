import type { NextRequest } from "next/server";
import type { Prisma } from "@/generated/prisma/client";

import { serializeAccountResponse } from "@/lib/api/serializers";
import { apiError } from "@/lib/api-error";
import {
  handleRouteError,
  jsonOk,
  parseJsonBody,
  parseQueryBool,
  parseQueryInt,
} from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { accountToResponse, serializeAccountMetadata } from "@/lib/services/core";
import { accountCreateSchema } from "@/lib/validations/account";

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const category = params.get("category") ?? undefined;
    const accountTypeId = parseQueryInt(params.get("account_type_id"));
    const isActive = params.has("is_active")
      ? (parseQueryBool(params.get("is_active")) ?? true)
      : true;
    const includeSummary = params.get("include_summary") === "true";

    const accounts = await prisma.account.findMany({
      where: {
        is_active: isActive,
        ...(accountTypeId ? { account_type_id: accountTypeId } : {}),
        ...(category ? { account_type: { category } } : {}),
      },
      include: { account_type: true },
      orderBy: { id: "asc" },
    });

    const responses = await Promise.all(
      accounts.map((account) => accountToResponse(prisma, account, includeSummary)),
    );
    return jsonOk(responses.map(serializeAccountResponse));
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const payload = parseJsonBody(accountCreateSchema, await request.json());
    const accountType = await prisma.accountType.findUnique({
      where: { id: payload.account_type_id },
    });
    if (!accountType) {
      return apiError(404, "계좌 유형을 찾을 수 없습니다.");
    }
    // 거래소 시세는 계좌의 기관을 기준으로 선택한다.
    if (accountType.code === "CRYPTO_EXCHANGE" && !["빗썸", "업비트"].includes(payload.institution ?? "")) {
      return apiError(400, "거래소는 빗썸 또는 업비트를 선택해 주세요.");
    }

    const created = await prisma.account.create({
      data: {
        account_type_id: payload.account_type_id,
        name: payload.name,
        institution: payload.institution ?? null,
        cash_balance: payload.cash_balance,
        metadata_json: (serializeAccountMetadata(payload.metadata ?? null) ??
          undefined) as Prisma.InputJsonValue | undefined,
      },
      include: { account_type: true },
    });

    const response = await accountToResponse(prisma, created);
    return jsonOk(serializeAccountResponse(response), { status: 201 });
  } catch (error) {
    return handleRouteError(error);
  }
}
