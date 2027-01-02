import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";

import {
  computeLinkedNetExpenseBreakdown,
  type SettlementLedgerTransactionInput,
} from "@/lib/services/ledger-comparison";
import { aggregateDailyTotals } from "@/lib/utils/ledger";
import type { LedgerTransaction } from "@/types/api";

function makeDailyTx(
  id: number,
  date: string,
  type: LedgerTransaction["type"],
  amount: number,
  excludeFromStats = false,
): LedgerTransaction {
  return {
    id,
    transaction_date: date,
    type,
    amount: String(amount),
    category: { id: 1, name: "외식", parent_name: "식비" },
    payment_method: { id: 1, name: "카드" },
    account_id: null,
    to_account_id: null,
    account_name: null,
    to_account_name: null,
    card: null,
    merchant: null,
    memo: null,
    is_fixed: false,
    exclude_from_stats: excludeFromStats,
    tags: [],
  };
}

describe("지출 제외(exclude_from_stats) 순수 집계 단위 테스트", () => {
  it("computeLinkedNetExpenseBreakdown은 exclude_from_stats=true 지출을 gross·net·고정/변동비·카테고리에서 제외한다", () => {
    const txs: SettlementLedgerTransactionInput[] = [
      {
        id: 1,
        transaction_date: "2027-01-05",
        type: "expense",
        amount: new Decimal(200_000),
        category_key: "식비",
        is_fixed: false,
        exclude_from_stats: false,
      },
      {
        id: 2,
        transaction_date: "2027-01-06",
        type: "expense",
        amount: new Decimal(80_000),
        category_key: "식비",
        is_fixed: true,
        exclude_from_stats: true,
      },
      {
        id: 3,
        transaction_date: "2027-01-07",
        type: "expense",
        amount: new Decimal(50_000),
        category_key: "데이트",
        is_fixed: false,
        exclude_from_stats: true,
      },
      // 방어 케이스: 지출 제외 거래를 가리키는 정산이 있더라도 오집계되지 않는다.
      {
        id: 4,
        transaction_date: "2027-01-08",
        type: "reimbursement_in",
        amount: new Decimal(40_000),
        linked_transaction_id: 2,
        category_key: "반환입금",
      },
    ];

    const result = computeLinkedNetExpenseBreakdown({
      year: 2027,
      month: 1,
      transactions: txs,
    });

    expect(result.gross_expense.toFixed()).toBe("200000");
    expect(result.net_expense.toFixed()).toBe("200000");
    expect(result.fixed_gross_expense.toFixed()).toBe("0");
    expect(result.variable_gross_expense.toFixed()).toBe("200000");
    expect(result.linked_reimbursement_in_total.toFixed()).toBe("0");
    expect(result.by_category).toHaveLength(1);
    expect(result.by_category[0]?.category_key).toBe("식비");
    expect(result.by_category[0]?.gross_amount.toFixed()).toBe("200000");
    expect(result.by_category[0]?.net_amount.toFixed()).toBe("200000");
  });

  it("aggregateDailyTotals는 exclude_from_stats=true 거래를 목록에는 유지하되 일별 지출 합계에서 제외한다", () => {
    const txs: LedgerTransaction[] = [
      makeDailyTx(1, "2027-01-10", "expense", 30_000, false),
      makeDailyTx(2, "2027-01-10", "expense", 90_000, true),
      makeDailyTx(3, "2027-01-10", "income", 100_000, false),
    ];

    const totals = aggregateDailyTotals(txs);
    const day = totals["2027-01-10"];

    expect(day).toBeDefined();
    expect(day.transactions).toHaveLength(3);
    expect(day.expense).toBe(30_000);
    expect(day.income).toBe(100_000);
  });
});
