import { describe, expect, it } from "vitest";

import {
  formatRecurringDay,
  formatRecurringItemLabel,
  formatRecurringPayment,
  sortRecurringItems,
  sumRecurringTotals,
} from "@/lib/utils/ledger";
import type { RecurringItem } from "@/types/api";

function makeRecurringItem(overrides: Partial<RecurringItem>): RecurringItem {
  return {
    id: 1,
    type: "expense",
    amount: "100000",
    category: { id: 1, name: "구독", parent_name: "문화" },
    payment_method: { id: 1, name: "계좌이체" },
    account_id: 10,
    to_account_id: null,
    account_name: "주거래 입출금",
    to_account_name: null,
    card: null,
    merchant: null,
    memo: null,
    frequency: "monthly",
    day_of_month: 1,
    is_active: true,
    ...overrides,
  };
}

describe("정기 항목 유틸", () => {
  it("formatRecurringDay는 매월 일자를 반환한다", () => {
    expect(formatRecurringDay(5)).toBe("매월 5일");
    expect(formatRecurringDay(31)).toBe("매월 31일");
  });

  it("sortRecurringItems는 day_of_month, id 오름차순으로 정렬한다", () => {
    const sorted = sortRecurringItems([
      makeRecurringItem({ id: 3, day_of_month: 25 }),
      makeRecurringItem({ id: 2, day_of_month: 10 }),
      makeRecurringItem({ id: 1, day_of_month: 10 }),
      makeRecurringItem({ id: 4, day_of_month: 1 }),
    ]);
    expect(sorted.map((item) => item.id)).toEqual([4, 1, 2, 3]);
  });

  it("formatRecurringPayment는 이체 항목의 출금·입금 계좌 흐름을 표시한다", () => {
    const transfer = makeRecurringItem({
      type: "transfer",
      account_name: "급여통장",
      to_account_name: "청년적금",
    });
    expect(formatRecurringPayment(transfer)).toBe("급여통장 → 청년적금");
    expect(formatRecurringPayment(makeRecurringItem({ type: "transfer", account_name: null, to_account_name: null }))).toBe(
      "내 계좌 간 이체",
    );
  });

  it("formatRecurringItemLabel은 이체 항목에서 적요·메모 우선으로 표시한다", () => {
    expect(
      formatRecurringItemLabel(
        makeRecurringItem({
          type: "transfer",
          category: { id: 99, name: "내부이체", parent_name: null },
          merchant: "청년적금",
        }),
      ),
    ).toBe("청년적금");
    expect(
      formatRecurringItemLabel(
        makeRecurringItem({
          type: "transfer",
          category: { id: 99, name: "내부이체", parent_name: null },
        }),
      ),
    ).toBe("내 계좌 간 이체");
  });

  it("sumRecurringTotals는 활성 항목의 수입·지출·이체를 분리 집계한다", () => {
    const totals = sumRecurringTotals([
      makeRecurringItem({ type: "income", amount: "3000000" }),
      makeRecurringItem({ type: "expense", amount: "500000" }),
      makeRecurringItem({ type: "transfer", amount: "700000" }),
      makeRecurringItem({ type: "transfer", amount: "200000", is_active: false }),
    ]);
    expect(totals).toEqual({
      income: 3000000,
      expense: 500000,
      transfer: 700000,
    });
  });
});
