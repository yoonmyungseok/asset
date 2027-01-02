// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Account, Card, LedgerTransaction, TaxCardTracker } from "@/types/api";

vi.mock("@/lib/api/client", () => ({
  api: {
    getCategories: vi.fn(),
    getPaymentMethods: vi.fn(),
    getCards: vi.fn(),
    getAccounts: vi.fn(),
    getLedgerTransactions: vi.fn(),
    createLedgerTransaction: vi.fn(),
    updateLedgerTransaction: vi.fn(),
    getTaxCardTracker: vi.fn(),
    updateTaxProfile: vi.fn(),
    reconcileTaxCard: vi.fn(),
    getTaxSavingSimulation: vi.fn(),
  },
}));

vi.mock("@/components/ledger/HometaxReconcileSection", () => ({
  HometaxReconcileSection: () => null,
}));

vi.mock("@/components/ledger/TaxSavingSimulatorSection", () => ({
  TaxSavingSimulatorSection: () => null,
}));

import { api } from "@/lib/api/client";
import LedgerTransactionGroup from "@/components/ledger/LedgerTransactionGroup";
import TransactionFormModal from "@/components/ledger/TransactionFormModal";
import TaxCardPage from "@/app/ledger/tax-card/page";

const ACCOUNTS: Account[] = [
  {
    id: 1,
    account_type_id: 1,
    name: "생활비통장",
    institution: "토스뱅크",
    cash_balance: "500000",
    metadata: {},
    is_active: true,
  },
];

const CARDS: Card[] = [
  {
    id: 10,
    name: "개인체크",
    card_type: "debit",
    is_group_card: false,
    institution: "토스뱅크",
    last_four: "1111",
    linked_account_id: 1,
    linked_account_name: "생활비통장",
    linked_liability_id: null,
    linked_liability_name: null,
    settlement_account_id: null,
    settlement_account_name: null,
    is_active: true,
  },
  {
    id: 11,
    name: "토스 모임카드",
    card_type: "debit",
    is_group_card: true,
    institution: "토스뱅크",
    last_four: "2222",
    linked_account_id: null,
    linked_account_name: null,
    linked_liability_id: null,
    linked_liability_name: null,
    settlement_account_id: null,
    settlement_account_name: null,
    is_active: true,
  },
];

const NORMAL_TX: LedgerTransaction = {
  id: 101,
  transaction_date: "2027-01-10",
  type: "expense",
  amount: "30000",
  category: { id: 11, name: "외식", parent_name: "식비" },
  payment_method: { id: 1, name: "카드" },
  account_id: 1,
  to_account_id: null,
  account_name: "생활비통장",
  to_account_name: null,
  card: { id: 10, name: "개인체크", card_type: "debit", is_group_card: false, institution: "토스뱅크", last_four: "1111" },
  linked_transaction_id: null,
  linked_transaction_summary: null,
  settled_amount: "0",
  settlement_count: 0,
  net_amount: "30000",
  merchant: "일반식당",
  memo: null,
  is_fixed: false,
  exclude_from_stats: false,
  tags: [],
};

const GROUP_CARD_TX: LedgerTransaction = {
  id: 102,
  transaction_date: "2027-01-10",
  type: "expense",
  amount: "80000",
  category: { id: 11, name: "외식", parent_name: "식비" },
  payment_method: { id: 1, name: "카드" },
  account_id: null,
  to_account_id: null,
  account_name: null,
  to_account_name: null,
  card: { id: 11, name: "토스 모임카드", card_type: "debit", is_group_card: true, institution: "토스뱅크", last_four: "2222" },
  linked_transaction_id: null,
  linked_transaction_summary: null,
  settled_amount: "0",
  settlement_count: 0,
  net_amount: "80000",
  merchant: "모임저녁",
  memo: null,
  is_fixed: false,
  exclude_from_stats: true,
  tags: [],
};

function makeTracker(overrides?: Partial<TaxCardTracker>): TaxCardTracker {
  return {
    year: 2027,
    total_salary: 60_000_000,
    child_count: 0,
    threshold: "15000000",
    eligible_total: "160000",
    excluded_stats_eligible_total: "110000",
    excluded_stats_eligible_count: 2,
    unmapped_total: "0",
    unmapped_count: 0,
    over_threshold: "0",
    progress_rate: "0.01",
    base_limit: 3_000_000,
    base_limit_label: "총급여 7,000만원 이하",
    status: "confirmed",
    raw_deduction: "0",
    expected_deduction: "0",
    scenario: {
      phase: "before_threshold",
      recommended_payment: "credit",
      remaining_to_threshold: "14840000",
      remaining_deduction_limit: "5000000",
      credit_rate_percent: 15,
      debit_cash_rate_percent: 30,
      summary: "시작선 미도달",
    },
    by_code: [],
    monthly: Array.from({ length: 12 }, (_, idx) => ({ month: idx + 1, eligible: "0" })),
    ...overrides,
  };
}

describe("S4 모임통장 체크카드 UI 단위 테스트", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getCategories).mockResolvedValue([
      {
        id: 1,
        name: "식비",
        type: "expense",
        parent_id: null,
        sort_order: 1,
        is_system: false,
        is_active: true,
        children: [
          { id: 11, name: "외식", parent_id: 1, type: "expense", sort_order: 1, is_system: false, is_active: true },
        ],
      },
    ]);
    vi.mocked(api.getPaymentMethods).mockResolvedValue([
      { id: 1, name: "카드", is_system: true },
      { id: 2, name: "계좌이체", is_system: true },
    ]);
    vi.mocked(api.getCards).mockResolvedValue(CARDS);
    vi.mocked(api.getAccounts).mockResolvedValue(ACCOUNTS);
    vi.mocked(api.getLedgerTransactions).mockResolvedValue({
      items: [NORMAL_TX, GROUP_CARD_TX],
      total: 2,
      page: 1,
      page_size: 200,
      total_pages: 1,
    });
    vi.mocked(api.createLedgerTransaction).mockResolvedValue(GROUP_CARD_TX);
    vi.mocked(api.updateLedgerTransaction).mockResolvedValue(GROUP_CARD_TX);
  });

  afterEach(() => {
    cleanup();
  });

  it("TransactionFormModal: 모임카드 선택 시 지출 통계 제외를 자동 체크하고 일반 카드로 바꾸면 해제하며 payload에 반영한다", async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();

    render(
      React.createElement(TransactionFormModal, {
        open: true,
        onClose,
        onSaved,
      }),
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue("결제 수단 선택")).toBeTruthy();
    });

    // 금액·결제수단(카드)·카테고리 선택
    fireEvent.change(screen.getByPlaceholderText("0"), { target: { value: "80000" } });
    fireEvent.change(screen.getByDisplayValue("결제 수단 선택"), { target: { value: "1" } });
    fireEvent.change(screen.getByDisplayValue("카테고리 선택"), { target: { value: "11" } });

    const cardSelect = screen.getByLabelText("카드 선택") as HTMLSelectElement;
    const excludeCheckbox = screen.getByLabelText("지출 통계 제외 (소득공제만 반영)") as HTMLInputElement;
    expect(excludeCheckbox.checked).toBe(false);

    // 모임카드 선택 → 자동 체크 + 안내 문구 표시
    fireEvent.change(cardSelect, { target: { value: "11" } });
    expect(excludeCheckbox.checked).toBe(true);
    expect(screen.getByText(/모임통장 공동 체크카드 결제입니다/)).toBeTruthy();

    // 일반 카드로 변경 → 자동 해제
    fireEvent.change(cardSelect, { target: { value: "10" } });
    expect(excludeCheckbox.checked).toBe(false);

    // 다시 모임카드 선택 후 저장
    fireEvent.change(cardSelect, { target: { value: "11" } });
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    await waitFor(() => {
      expect(api.createLedgerTransaction).toHaveBeenCalledTimes(1);
    });
    expect(api.createLedgerTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "expense",
        amount: 80000,
        card_id: 11,
        exclude_from_stats: true,
        is_fixed: false,
      }),
    );
  });

  it("TransactionFormModal: 반환입금 원거래 연결 목록에서 지출 제외 거래를 제외한다", async () => {
    render(
      React.createElement(TransactionFormModal, {
        open: true,
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "반환 입금" })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole("button", { name: "반환 입금" }));

    const select = screen.getByLabelText("원거래 연결 (선택)") as HTMLSelectElement;
    const optionTexts = Array.from(select.options).map((o) => o.textContent ?? "");
    expect(optionTexts.some((t) => t.includes("일반식당"))).toBe(true);
    expect(optionTexts.some((t) => t.includes("모임저녁"))).toBe(false);
  });

  it("LedgerTransactionGroup: 지출 제외 거래에 배지를 표시하고 일별 지출 소계에서 제외한다", () => {
    render(
      React.createElement(LedgerTransactionGroup, {
        date: "2027-01-10",
        transactions: [NORMAL_TX, GROUP_CARD_TX],
        onEdit: vi.fn(),
        onDelete: vi.fn(),
      }),
    );

    expect(screen.getByText("지출 제외 · 소득공제")).toBeTruthy();
    // 일별 지출 소계는 일반 30,000원만 합산 (모임카드 80,000원 제외)
    expect(screen.getByText("지출 30,000원")).toBeTruthy();
  });

  it("TaxCardPage: 모임카드 포함 건수가 1건 이상이면 보조 배지를 표시하고 0건이면 숨긴다", async () => {
    vi.mocked(api.getTaxCardTracker).mockResolvedValueOnce(makeTracker());

    render(React.createElement(TaxCardPage));

    await waitFor(() => {
      expect(screen.getByText(/모임카드\(지출 제외\) 포함 110,000원 \(2건\)/)).toBeTruthy();
    });
    expect(screen.getByText(/모임통장 공동 체크카드 결제분은 가계부 지출 합계에는 빠지지만/)).toBeTruthy();

    cleanup();
    vi.mocked(api.getTaxCardTracker).mockResolvedValueOnce(
      makeTracker({ excluded_stats_eligible_total: "0", excluded_stats_eligible_count: 0 }),
    );
    render(React.createElement(TaxCardPage));

    await waitFor(() => {
      expect(screen.getByText("공제대상 누적")).toBeTruthy();
    });
    expect(screen.queryByText(/모임카드\(지출 제외\) 포함/)).toBeNull();
  });
});
