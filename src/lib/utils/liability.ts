import type { Liability, LiabilityInstallment } from '@/types/api';

/**
 * Calculates the next 1-month payment amount for a liability installment,
 * matching the server-side `payLiabilityInstallment` rounding logic.
 */
export function getMonthlyInstallmentAmount(
  inst: Pick<LiabilityInstallment, 'remaining_amount' | 'remaining_months'>,
): number {
  const remainingAmount = Number(inst.remaining_amount);
  if (!Number.isFinite(remainingAmount) || remainingAmount <= 0 || inst.remaining_months <= 0) {
    return 0;
  }
  if (inst.remaining_months === 1) {
    return remainingAmount;
  }
  return Math.min(remainingAmount, Math.round(remainingAmount / inst.remaining_months));
}

export interface LiabilityPaymentSummary {
  currentBalance: number;
  installmentRemainingSum: number;
  monthlyInstallmentSum: number;
  nonInstallmentBalance: number;
  monthlyTotalDue: number;
}

/**
 * Summarizes total remaining balance, installment totals, and monthly payment due
 * for a single liability (such as a credit card).
 */
export function getLiabilityPaymentSummary(
  liability: Pick<Liability, 'current_balance' | 'installments'>,
): LiabilityPaymentSummary {
  const currentBalance = Math.max(0, Number(liability.current_balance) || 0);
  const installments = liability.installments ?? [];

  let installmentRemainingSum = 0;
  let monthlyInstallmentSum = 0;

  for (const inst of installments) {
    const remaining = Number(inst.remaining_amount);
    if (Number.isFinite(remaining) && remaining > 0) {
      installmentRemainingSum += remaining;
    }
    monthlyInstallmentSum += getMonthlyInstallmentAmount(inst);
  }

  const nonInstallmentBalance = Math.max(0, currentBalance - installmentRemainingSum);
  const monthlyTotalDue = nonInstallmentBalance + monthlyInstallmentSum;

  return {
    currentBalance,
    installmentRemainingSum,
    monthlyInstallmentSum,
    nonInstallmentBalance,
    monthlyTotalDue,
  };
}
