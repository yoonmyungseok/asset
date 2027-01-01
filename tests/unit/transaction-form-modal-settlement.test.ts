/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TransactionFormModal from "@/components/ledger/TransactionFormModal";
import { api } from "@/lib/api/client";
import type { Account, LedgerTransaction } from "@/types/api";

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

const CHECKING_ACCOUNT: Account = {
  id: 1,
  account_type_id: 1,
  account_type_name: "입출금",
  account_type_code: "CHECKING",
  name: "주거래통장",
  institution: "우리은행",
  cash_balance: "500000",
  is_active: true,
  created_at: "2027-01-01T00:00:00.000Z",
};

const EXPENSE_PARENT: LedgerTransaction = {
  id: 101,
  transaction_date: "2027-01-10",
  type: "expense",
  amount: "20000",
  category: { id: 10, name: "외식", parent_name: "식비" },
  payment_method: { id: 1, name: "계좌이체" },
  account_id: 1,
  to_account_id: null,
  account_name: "주거래통장",
  to_account_name: null,
  card: null,
  linked_transaction_id: null,
  linked_transaction_summary: null,
  settled_amount: "0",
  settlement_count: 0,
  net_amount: "20000",
  merchant: "점심식당",
  memo: null,
  is_fixed: false,
  tags: [],
};

const REIMBURSEMENT_OUT_PARENT: LedgerTransaction = {
  ...EXPENSE_PARENT,
  id: 102,
  type: "reimbursement_out",
  amount: "50000",
  net_amount: "50000",
  category: { id: 20, name: "반환예정", parent_name: null },
  payment_method: null,
  merchant: "친구 대납",
};

describe("TransactionFormModal 더치페이 정산 UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getCategories).mockResolvedValue([]);
    vi.mocked(api.getPaymentMethods).mockResolvedValue([
      { id: 1, name: "계좌이체", is_system: true },
    ]);
    vi.mocked(api.getCards).mockResolvedValue([]);
    vi.mocked(api.getAccounts).mockResolvedValue([CHECKING_ACCOUNT]);
    vi.mocked(api.getLedgerTransactions).mockResolvedValue({
      items: [EXPENSE_PARENT, REIMBURSEMENT_OUT_PARENT],
      total: 2,
      page: 1,
      page_size: 200,
      total_pages: 1,
    });
    vi.mocked(api.createLedgerTransaction).mockResolvedValue(EXPENSE_PARENT);
    vi.mocked(api.updateLedgerTransaction).mockResolvedValue(EXPENSE_PARENT);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("지출 원거래 [정산 받기] 프리필 시 잔여 반액·원거래 연결·적요·계좌가 세팅되고 linked_transaction_id로 저장된다", async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();

    render(
      React.createElement(TransactionFormModal, {
        open: true,
        presetSettlementTarget: EXPENSE_PARENT,
        onClose,
        onSaved,
      }),
    );

    await waitFor(() => {
      expect(screen.getByLabelText("원거래 연결 (선택)")).toBeTruthy();
    });

    const linkedSelect = screen.getByLabelText("원거래 연결 (선택)") as HTMLSelectElement;
    const amountInput = screen.getByPlaceholderText("0") as HTMLInputElement;
    const merchantInput = screen.getByPlaceholderText(/회식비 1\/N 정산 환급/) as HTMLInputElement;

    expect(linkedSelect.value).toBe("101");
    expect(amountInput.value).toBe("10,000");
    expect(merchantInput.value).toBe("점심식당 정산");
    expect(screen.getByText(/연결 원거래 잔여 정산 가능 금액: 20,000원/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    await waitFor(() => {
      expect(api.createLedgerTransaction).toHaveBeenCalledTimes(1);
    });
    expect(api.createLedgerTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "reimbursement_in",
        amount: 10000,
        account_id: 1,
        linked_transaction_id: 101,
        merchant: "점심식당 정산",
      }),
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("반환예정 원거래 프리필 시 잔여 전액이 추천 금액으로 입력된다", async () => {
    render(
      React.createElement(TransactionFormModal, {
        open: true,
        presetSettlementTarget: REIMBURSEMENT_OUT_PARENT,
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(screen.getByLabelText("원거래 연결 (선택)")).toBeTruthy();
    });

    expect((screen.getByLabelText("원거래 연결 (선택)") as HTMLSelectElement).value).toBe("102");
    expect((screen.getByPlaceholderText("0") as HTMLInputElement).value).toBe("50,000");
  });

  it("연결 원거래 잔여 정산 가능 금액 초과 입력 시 인라인 경고를 표시하고 저장을 차단한다", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});

    render(
      React.createElement(TransactionFormModal, {
        open: true,
        presetSettlementTarget: EXPENSE_PARENT,
        onClose: vi.fn(),
        onSaved: vi.fn(),
      }),
    );

    await waitFor(() => {
      expect(screen.getByPlaceholderText("0")).toBeTruthy();
    });

    fireEvent.change(screen.getByPlaceholderText("0"), { target: { value: "25000" } });

    expect(screen.getByText("정산 가능 잔여 금액(20,000원)을 초과했습니다.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    expect(alertSpy).toHaveBeenCalledWith(
      "연결된 원거래의 잔여 정산 가능 금액(20,000원)을 초과할 수 없습니다.",
    );
    expect(api.createLedgerTransaction).not.toHaveBeenCalled();
  });

  it("정산 입금 수정 시 자기 자신 기존 금액을 잔여 가능액에 합산해 정상 수정을 허용한다", async () => {
    const onSaved = vi.fn();
    const partialParent: LedgerTransaction = {
      ...EXPENSE_PARENT,
      settled_amount: "10000",
      settlement_count: 1,
      net_amount: "10000",
    };
    const editingSettlement: LedgerTransaction = {
      ...EXPENSE_PARENT,
      id: 201,
      type: "reimbursement_in",
      amount: "10000",
      linked_transaction_id: 101,
      linked_transaction_summary: {
        id: 101,
        transaction_date: "2027-01-10",
        type: "expense",
        amount: "20000",
        category: { id: 10, name: "외식", parent_name: "식비" },
        merchant: "점심식당",
        memo: null,
      },
      settled_amount: "0",
      settlement_count: 0,
      net_amount: "10000",
    };
    vi.mocked(api.getLedgerTransactions).mockResolvedValue({
      items: [partialParent],
      total: 1,
      page: 1,
      page_size: 200,
      total_pages: 1,
    });

    render(
      React.createElement(TransactionFormModal, {
        open: true,
        transaction: editingSettlement,
        onClose: vi.fn(),
        onSaved,
      }),
    );

    await waitFor(() => {
      expect(screen.getByLabelText("원거래 연결 (선택)")).toBeTruthy();
    });

    // 잔여 10,000 + 본인 기존 10,000 = 20,000원까지 가능
    expect(screen.getByText(/연결 원거래 잔여 정산 가능 금액: 20,000원/)).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText("0"), { target: { value: "15000" } });
    expect(screen.queryByText(/초과했습니다/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    await waitFor(() => {
      expect(api.updateLedgerTransaction).toHaveBeenCalledWith(
        201,
        expect.objectContaining({
          amount: 15000,
          linked_transaction_id: 101,
        }),
      );
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("정산이 연결된 원거래 삭제 시 미연결 전환 경고를 confirm에 표시한다", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const onDelete = vi.fn();
    const onClose = vi.fn();
    const linkedParent: LedgerTransaction = {
      ...EXPENSE_PARENT,
      settled_amount: "15000",
      settlement_count: 2,
      net_amount: "5000",
    };

    render(
      React.createElement(TransactionFormModal, {
        open: true,
        transaction: linkedParent,
        onClose,
        onSaved: vi.fn(),
        onDelete,
      }),
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "삭제" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "삭제" }));

    expect(confirmSpy).toHaveBeenCalledWith(
      "이 거래에 연결된 정산 2건(합계 15,000원)이 미연결 상태로 전환됩니다.\n이 거래 내역을 삭제하시겠습니까?",
    );
    expect(onDelete).toHaveBeenCalledWith(101);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("연결된 정산이 없는 거래 삭제 시 기본 확인 문구를 표시한다", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    const onDelete = vi.fn();

    render(
      React.createElement(TransactionFormModal, {
        open: true,
        transaction: EXPENSE_PARENT,
        onClose: vi.fn(),
        onSaved: vi.fn(),
        onDelete,
      }),
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "삭제" })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "삭제" }));

    expect(confirmSpy).toHaveBeenCalledWith("이 거래 내역을 삭제하시겠습니까?");
    expect(onDelete).not.toHaveBeenCalled();
  });
});
