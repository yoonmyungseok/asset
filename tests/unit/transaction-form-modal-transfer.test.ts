/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TransactionFormModal from "@/components/ledger/TransactionFormModal";
import { api } from "@/lib/api/client";
import type { Account } from "@/types/api";

vi.mock("@/lib/api/client", () => ({
  api: {
    getCategories: vi.fn(),
    getPaymentMethods: vi.fn(),
    getCards: vi.fn(),
    getAccounts: vi.fn(),
    getLedgerTransactions: vi.fn(),
    createLedgerTransaction: vi.fn(),
    updateLedgerTransaction: vi.fn(),
  },
}));

const ACCOUNTS: Account[] = [
  {
    id: 1,
    account_type_id: 1,
    account_type_name: "입출금",
    account_type_code: "CHECKING",
    name: "주거래통장",
    institution: "우리은행",
    cash_balance: "500000",
    is_active: true,
    created_at: "2027-01-01T00:00:00.000Z",
  },
  {
    id: 2,
    account_type_id: 1,
    account_type_name: "입출금",
    account_type_code: "CHECKING",
    name: "비상금통장",
    institution: "토스뱅크",
    cash_balance: "300000",
    is_active: true,
    created_at: "2027-01-01T00:00:00.000Z",
  },
];

describe("TransactionFormModal 계좌이체 입력 순서", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getCategories).mockResolvedValue([
      {
        id: 1,
        name: "식비",
        type: "expense",
        parent_id: null,
        is_system: false,
        sort_order: 1,
        children: [
          {
            id: 10,
            name: "외식",
            type: "expense",
            parent_id: 1,
            is_system: false,
            sort_order: 1,
          },
        ],
      },
    ]);
    vi.mocked(api.getPaymentMethods).mockResolvedValue([
      { id: 1, name: "계좌이체", is_system: true },
      { id: 2, name: "카드", is_system: true },
    ]);
    vi.mocked(api.getCards).mockResolvedValue([]);
    vi.mocked(api.getAccounts).mockResolvedValue(ACCOUNTS);
    vi.mocked(api.getLedgerTransactions).mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 200,
      total_pages: 1,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("결제수단을 계좌이체로 선택하면 이체 유형이 카테고리보다 먼저 렌더링된다", async () => {
    render(
      React.createElement(TransactionFormModal, {
        open: true,
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(screen.getByText("결제 수단")).toBeTruthy();
    });

    const paymentMethodSelect = screen
      .getByText("결제 수단")
      .parentElement?.querySelector("select");
    expect(paymentMethodSelect).toBeTruthy();

    fireEvent.change(paymentMethodSelect!, { target: { value: "1" } });

    const transferTypeLabel = screen.getByText("이체 유형");
    const withdrawAccountLabel = screen.getByText("출금 계좌");
    const categoryLabel = screen.getByText("카테고리");

    // 이체 유형과 출금 계좌가 카테고리보다 DOM 상 앞에 위치해야 한다.
    expect(
      transferTypeLabel.compareDocumentPosition(categoryLabel) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      withdrawAccountLabel.compareDocumentPosition(categoryLabel) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // 내 계좌 간 이체 전환 시 카테고리는 숨겨지고 입금 계좌가 나타난다.
    const transferTypeSelect = transferTypeLabel.parentElement?.querySelector("select");
    expect(transferTypeSelect).toBeTruthy();
    fireEvent.change(transferTypeSelect!, { target: { value: "internal" } });

    expect(screen.queryByText("카테고리")).toBeNull();
    expect(screen.getByText("입금 계좌")).toBeTruthy();
  });
});
