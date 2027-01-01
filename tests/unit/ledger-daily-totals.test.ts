import { describe, expect, it } from 'vitest';

import type { LedgerTransaction } from '@/types/api';
import { aggregateDailyTotals } from '@/lib/utils/ledger';

function makeTx(
  id: number,
  type: LedgerTransaction['type'],
  amount: string,
  date = '2027-01-15T00:00:00.000Z',
): LedgerTransaction {
  return {
    id,
    transaction_date: date,
    type,
    amount,
    category: { id: 1, name: '반환예정', parent_name: null },
    account_id: 1,
    to_account_id: null,
    merchant: null,
    memo: null,
    is_fixed: false,
    tags: [],
  } as LedgerTransaction;
}

describe('aggregateDailyTotals', () => {
  it('반환예정 이체·반환입금은 계좌 이동이지만 일별 지출·수입에 합산하지 않는다', () => {
    const totals = aggregateDailyTotals([
      makeTx(1, 'expense', '10000'),
      makeTx(2, 'reimbursement_out', '50000'),
      makeTx(3, 'income', '20000'),
      makeTx(4, 'reimbursement_in', '50000'),
    ]);

    const day = totals['2027-01-15'];
    expect(day.transactions).toHaveLength(4);
    expect(day.expense).toBe(10000);
    expect(day.income).toBe(20000);
  });
});
