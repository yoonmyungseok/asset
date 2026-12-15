import { describe, expect, it } from 'vitest';

import { getLiabilityPaymentSummary, getMonthlyInstallmentAmount } from '@/lib/utils/liability';

describe('getMonthlyInstallmentAmount', () => {
  it('returns 0 when paid off or invalid', () => {
    expect(getMonthlyInstallmentAmount({ remaining_amount: '0', remaining_months: 3 })).toBe(0);
    expect(getMonthlyInstallmentAmount({ remaining_amount: '100000', remaining_months: 0 })).toBe(0);
  });

  it('returns full remaining amount when 1 month left', () => {
    expect(getMonthlyInstallmentAmount({ remaining_amount: '33334', remaining_months: 1 })).toBe(33334);
  });

  it('rounds half-up per month for multiple remaining months', () => {
    expect(getMonthlyInstallmentAmount({ remaining_amount: '100000', remaining_months: 3 })).toBe(33333);
    expect(getMonthlyInstallmentAmount({ remaining_amount: '600000', remaining_months: 6 })).toBe(100000);
  });
});

describe('getLiabilityPaymentSummary', () => {
  it('computes monthly total due combining lump-sum balance and monthly installments', () => {
    const summary = getLiabilityPaymentSummary({
      current_balance: '1900000',
      installments: [
        { remaining_amount: '600000', remaining_months: 6 },
        { remaining_amount: '300000', remaining_months: 3 },
      ],
    });

    expect(summary).toEqual({
      currentBalance: 1900000,
      installmentRemainingSum: 900000,
      monthlyInstallmentSum: 200000,
      nonInstallmentBalance: 1000000,
      monthlyTotalDue: 1200000,
    });
  });

  it('handles card with only installments', () => {
    const summary = getLiabilityPaymentSummary({
      current_balance: '900000',
      installments: [
        { remaining_amount: '600000', remaining_months: 6 },
        { remaining_amount: '300000', remaining_months: 3 },
      ],
    });

    expect(summary).toEqual({
      currentBalance: 900000,
      installmentRemainingSum: 900000,
      monthlyInstallmentSum: 200000,
      nonInstallmentBalance: 0,
      monthlyTotalDue: 200000,
    });
  });

  it('handles card with no installments', () => {
    const summary = getLiabilityPaymentSummary({
      current_balance: '500000',
      installments: [],
    });

    expect(summary).toEqual({
      currentBalance: 500000,
      installmentRemainingSum: 0,
      monthlyInstallmentSum: 0,
      nonInstallmentBalance: 500000,
      monthlyTotalDue: 500000,
    });
  });
});
