import Decimal from "decimal.js";

import { prisma } from "@/lib/db";
import { toDecimal } from "@/lib/decimal";
import { ServiceError } from "@/lib/service-error";

export interface CreateInstallmentInput {
  name: string;
  total_amount?: Decimal.Value;
  remaining_amount: Decimal.Value;
  total_months: number;
  remaining_months?: number;
  memo?: string | null;
}

export interface UpdateInstallmentInput {
  name?: string;
  total_amount?: Decimal.Value;
  remaining_amount?: Decimal.Value;
  total_months?: number;
  remaining_months?: number;
  memo?: string | null;
  is_active?: boolean;
}

export async function createLiabilityInstallment(
  liabilityId: number,
  input: CreateInstallmentInput,
) {
  const remainingAmount = toDecimal(input.remaining_amount);
  if (remainingAmount.lt(0)) {
    throw new ServiceError(400, "남은 금액은 0 이상이어야 합니다.");
  }
  const totalAmount =
    input.total_amount !== undefined ? toDecimal(input.total_amount) : remainingAmount;
  const remainingMonths = input.remaining_months ?? input.total_months;
  if (remainingMonths > input.total_months) {
    throw new ServiceError(400, "남은 횟수는 총 할부 개월 수를 초과할 수 없습니다.");
  }

  return prisma.$transaction(async (tx) => {
    const liability = await tx.liability.findUnique({ where: { id: liabilityId } });
    if (!liability) {
      throw new ServiceError(404, "부채를 찾을 수 없습니다.");
    }

    const installment = await tx.liabilityInstallment.create({
      data: {
        liability_id: liabilityId,
        name: input.name,
        total_amount: totalAmount,
        remaining_amount: remainingAmount,
        total_months: input.total_months,
        remaining_months: remainingMonths,
        memo: input.memo ?? null,
      },
    });

    if (remainingAmount.gt(0)) {
      await tx.liability.update({
        where: { id: liabilityId },
        data: {
          current_balance: toDecimal(liability.current_balance).plus(remainingAmount),
        },
      });
      await tx.liabilityTransaction.create({
        data: {
          liability_id: liabilityId,
          transaction_date: new Date(),
          type: "charge",
          amount: remainingAmount,
          memo: `${input.name} 할부 등록 (${input.total_months}개월)`,
        },
      });
    }

    return installment;
  });
}

export async function payLiabilityInstallment(liabilityId: number, installmentId: number) {
  return prisma.$transaction(async (tx) => {
    const liability = await tx.liability.findUnique({ where: { id: liabilityId } });
    if (!liability) {
      throw new ServiceError(404, "부채를 찾을 수 없습니다.");
    }

    const installment = await tx.liabilityInstallment.findFirst({
      where: { id: installmentId, liability_id: liabilityId, is_active: true },
    });
    if (!installment) {
      throw new ServiceError(404, "할부 내역을 찾을 수 없습니다.");
    }

    const remainingAmount = toDecimal(installment.remaining_amount);
    if (installment.remaining_months <= 0 || remainingAmount.lte(0)) {
      throw new ServiceError(400, "이미 완납된 할부입니다.");
    }

    const payAmount =
      installment.remaining_months === 1
        ? remainingAmount
        : Decimal.min(
            remainingAmount,
            remainingAmount
              .div(installment.remaining_months)
              .toDecimalPlaces(0, Decimal.ROUND_HALF_UP),
          );

    const newRemainingAmount = Decimal.max(0, remainingAmount.minus(payAmount));
    const newRemainingMonths = installment.remaining_months - 1;

    const updated = await tx.liabilityInstallment.update({
      where: { id: installmentId },
      data: {
        remaining_amount: newRemainingAmount,
        remaining_months: newRemainingMonths,
      },
    });

    await tx.liability.update({
      where: { id: liabilityId },
      data: {
        current_balance: Decimal.max(0, toDecimal(liability.current_balance).minus(payAmount)),
      },
    });

    await tx.liabilityTransaction.create({
      data: {
        liability_id: liabilityId,
        transaction_date: new Date(),
        type: "payment",
        amount: payAmount,
        memo: `${installment.name} 할부 1회 납부 (${newRemainingMonths}회 남음)`,
      },
    });

    return updated;
  });
}

export async function updateLiabilityInstallment(
  liabilityId: number,
  installmentId: number,
  input: UpdateInstallmentInput,
) {
  return prisma.$transaction(async (tx) => {
    const liability = await tx.liability.findUnique({ where: { id: liabilityId } });
    if (!liability) {
      throw new ServiceError(404, "부채를 찾을 수 없습니다.");
    }

    const existing = await tx.liabilityInstallment.findFirst({
      where: { id: installmentId, liability_id: liabilityId },
    });
    if (!existing) {
      throw new ServiceError(404, "할부 내역을 찾을 수 없습니다.");
    }

    const nextTotalMonths = input.total_months ?? existing.total_months;
    const nextRemainingMonths = input.remaining_months ?? existing.remaining_months;
    if (nextRemainingMonths > nextTotalMonths) {
      throw new ServiceError(400, "남은 횟수는 총 할부 개월 수를 초과할 수 없습니다.");
    }

    const oldRemaining = existing.is_active ? toDecimal(existing.remaining_amount) : new Decimal(0);
    const nextRemaining =
      input.remaining_amount !== undefined
        ? toDecimal(input.remaining_amount)
        : toDecimal(existing.remaining_amount);
    if (nextRemaining.lt(0)) {
      throw new ServiceError(400, "남은 금액은 0 이상이어야 합니다.");
    }
    const nextActive = input.is_active ?? existing.is_active;
    const effectiveNewRemaining = nextActive ? nextRemaining : new Decimal(0);
    const delta = effectiveNewRemaining.minus(oldRemaining);

    const updated = await tx.liabilityInstallment.update({
      where: { id: installmentId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.total_amount !== undefined ? { total_amount: toDecimal(input.total_amount) } : {}),
        ...(input.remaining_amount !== undefined ? { remaining_amount: nextRemaining } : {}),
        ...(input.total_months !== undefined ? { total_months: input.total_months } : {}),
        ...(input.remaining_months !== undefined
          ? { remaining_months: input.remaining_months }
          : {}),
        ...(input.memo !== undefined ? { memo: input.memo } : {}),
        ...(input.is_active !== undefined ? { is_active: input.is_active } : {}),
      },
    });

    if (!delta.isZero()) {
      await tx.liability.update({
        where: { id: liabilityId },
        data: {
          current_balance: Decimal.max(0, toDecimal(liability.current_balance).plus(delta)),
        },
      });
    }

    return updated;
  });
}

export async function deleteLiabilityInstallment(liabilityId: number, installmentId: number) {
  return prisma.$transaction(async (tx) => {
    const liability = await tx.liability.findUnique({ where: { id: liabilityId } });
    if (!liability) {
      throw new ServiceError(404, "부채를 찾을 수 없습니다.");
    }

    const existing = await tx.liabilityInstallment.findFirst({
      where: { id: installmentId, liability_id: liabilityId },
    });
    if (!existing) {
      throw new ServiceError(404, "할부 내역을 찾을 수 없습니다.");
    }

    await tx.liabilityInstallment.delete({ where: { id: installmentId } });

    const remainingAmount = toDecimal(existing.remaining_amount);
    if (existing.is_active && remainingAmount.gt(0)) {
      await tx.liability.update({
        where: { id: liabilityId },
        data: {
          current_balance: Decimal.max(
            0,
            toDecimal(liability.current_balance).minus(remainingAmount),
          ),
        },
      });
    }
  });
}
