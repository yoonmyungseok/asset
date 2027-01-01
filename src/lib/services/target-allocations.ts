import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import Decimal from "decimal.js";

import { toDecimal } from "@/lib/decimal";
import { ServiceError } from "@/lib/service-error";

type DbClient = PrismaClient | Prisma.TransactionClient;

export const TARGET_ALLOCATION_INCLUDE = {
  account: true,
} as const;

export type TargetAllocationUpsertInput = {
  account_id: number;
  target_weight_percent: Decimal;
  tolerance_band_percent: Decimal;
};

export type TargetAllocationItem = {
  id: number;
  account_id: number;
  account_name: string;
  target_weight_percent: Decimal;
  tolerance_band_percent: Decimal;
};

export type TargetAllocationSummary = {
  items: TargetAllocationItem[];
  /** 목표를 설정한 활성 계좌들의 목표 비중 합계. */
  total_weight_percent: Decimal;
  /** 합계가 정확히 100%인지 여부 (M4-2 완료 기준). */
  is_balanced: boolean;
  /** total − 100 (0이면 균형). */
  unbalanced_by: Decimal;
};

/**
 * 목표 비중 합계를 계산한다. M4-2 결정사항: 합계 100%는 목표가 설정된
 * 활성 계좌들을 기준으로 하며, 비활성 계좌의 행은 집계에서 제외한다.
 * Decimal exact 비교이므로 소수 둘째 자리까지의 입력은 오차 없이 판정된다.
 */
export function summarizeTargetAllocations(
  rows: Array<{
    id: number;
    account_id: number;
    target_weight_percent: Decimal.Value;
    tolerance_band_percent: Decimal.Value;
    account: { name: string };
  }>,
): TargetAllocationSummary {
  const items: TargetAllocationItem[] = rows.map((row) => ({
    id: row.id,
    account_id: row.account_id,
    account_name: row.account.name,
    target_weight_percent: toDecimal(row.target_weight_percent),
    tolerance_band_percent: toDecimal(row.tolerance_band_percent),
  }));
  items.sort((a, b) => {
    const byWeight = b.target_weight_percent.comparedTo(a.target_weight_percent);
    if (byWeight !== 0) {
      return byWeight;
    }
    return a.account_name.localeCompare(b.account_name, "ko");
  });
  const total = items.reduce(
    (sum, item) => sum.plus(item.target_weight_percent),
    new Decimal(0),
  );
  const unbalancedBy = total.minus(100);
  return {
    items,
    total_weight_percent: total,
    is_balanced: unbalancedBy.isZero(),
    unbalanced_by: unbalancedBy,
  };
}

async function assertAllocatableAccount(db: DbClient, accountId: number) {
  const account = await db.account.findUnique({ where: { id: accountId } });
  if (!account) {
    throw new ServiceError(404, "계좌를 찾을 수 없습니다.");
  }
  if (!account.is_active) {
    throw new ServiceError(422, "목표 비중은 활성 계좌에만 설정할 수 있습니다.");
  }
  return account;
}

export async function upsertTargetAllocation(
  db: DbClient,
  input: TargetAllocationUpsertInput,
) {
  const account = await assertAllocatableAccount(db, input.account_id);
  const row = await db.accountTargetAllocation.upsert({
    where: { account_id: input.account_id },
    create: {
      account_id: input.account_id,
      target_weight_percent: input.target_weight_percent,
      tolerance_band_percent: input.tolerance_band_percent,
    },
    update: {
      target_weight_percent: input.target_weight_percent,
      tolerance_band_percent: input.tolerance_band_percent,
    },
    include: TARGET_ALLOCATION_INCLUDE,
  });
  return { row, account };
}

export async function updateTargetAllocation(
  db: DbClient,
  id: number,
  input: Omit<TargetAllocationUpsertInput, "account_id">,
) {
  const existing = await db.accountTargetAllocation.findUnique({
    where: { id },
    include: TARGET_ALLOCATION_INCLUDE,
  });
  if (!existing) {
    throw new ServiceError(404, "목표 비중을 찾을 수 없습니다.");
  }
  if (!existing.account.is_active) {
    throw new ServiceError(422, "목표 비중은 활성 계좌에만 설정할 수 있습니다.");
  }
  return db.accountTargetAllocation.update({
    where: { id },
    data: {
      target_weight_percent: input.target_weight_percent,
      tolerance_band_percent: input.tolerance_band_percent,
    },
    include: TARGET_ALLOCATION_INCLUDE,
  });
}

export async function deleteTargetAllocation(db: DbClient, id: number) {
  const existing = await db.accountTargetAllocation.findUnique({ where: { id } });
  if (!existing) {
    throw new ServiceError(404, "목표 비중을 찾을 수 없습니다.");
  }
  await db.accountTargetAllocation.delete({ where: { id } });
}

/**
 * 목표가 설정된 활성 계좌들의 행과 합계 100% 여부를 반환한다.
 * 행이 하나도 없으면 M4-3의 NO_DATA 폴백과 같은 기준으로 null을 반환한다.
 */
export async function getTargetAllocationSummary(
  db: DbClient,
): Promise<TargetAllocationSummary | null> {
  const rows = await db.accountTargetAllocation.findMany({
    where: { account: { is_active: true } },
    include: TARGET_ALLOCATION_INCLUDE,
  });
  if (rows.length === 0) {
    return null;
  }
  return summarizeTargetAllocations(rows);
}
