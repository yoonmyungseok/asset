/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import InvestmentTxFormModal from "@/components/investment/InvestmentTxFormModal";
import { api } from "@/lib/api/client";
import type { Holding, InvestmentTransaction } from "@/types/api";

vi.mock("@/lib/api/client", () => ({
  api: {
    getHoldings: vi.fn(),
    createInvestmentTransaction: vi.fn(),
    updateInvestmentTransaction: vi.fn(),
    searchMarket: vi.fn(),
  },
}));

const BOND_MIXED_HOLDING: Holding = {
  id: 42,
  account_id: 10,
  asset_class: "bond_mixed",
  symbol: "438080.KS",
  name: "ACE 미국S&P500미국채혼합50액티브",
  quantity: "10",
  avg_cost_price: "15000",
  current_price: "16000",
  manual_price: null,
  interest_rate: null,
  start_date: null,
  maturity_date: null,
  last_price_updated_at: null,
  cost_basis: "150000",
  market_value: "160000",
  unrealized_gain: "10000",
  return_rate: "6.67",
  daily_gain: "0",
  daily_return_rate: "0",
  portfolio_weight_percent: "100",
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

function getFieldControl<T extends HTMLInputElement | HTMLSelectElement>(labelText: string): T {
  const label = screen.getByText(labelText);
  const control = label.parentElement?.querySelector("input, select");
  if (!control) {
    throw new Error(`Control not found for label: ${labelText}`);
  }
  return control as T;
}

describe("InvestmentTxFormModal bond_mixed handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getHoldings).mockResolvedValue([BOND_MIXED_HOLDING]);
    vi.mocked(api.createInvestmentTransaction).mockResolvedValue({} as InvestmentTransaction);
    vi.mocked(api.updateInvestmentTransaction).mockResolvedValue({} as InvestmentTransaction);
    vi.mocked(api.searchMarket).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
  });

  it("신규 매수 시 bond_mixed 자산 유형과 종목·수량·단가 payload를 유지한다", async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();

    render(
      React.createElement(InvestmentTxFormModal, {
        open: true,
        onClose,
        onSaved,
        accountId: 10,
        accountMode: "investment",
      }),
    );

    await waitFor(() => {
      expect(api.getHoldings).toHaveBeenCalledWith(10);
    });

    fireEvent.change(getFieldControl<HTMLSelectElement>("유형"), {
      target: { value: "buy" },
    });

    const assetClassSelect = getFieldControl<HTMLSelectElement>("자산 유형");
    expect(screen.getByRole("option", { name: "채권혼합형(안전자산)" })).toBeTruthy();

    fireEvent.change(assetClassSelect, {
      target: { value: "bond_mixed" },
    });

    fireEvent.change(getFieldControl<HTMLInputElement>("종목코드"), {
      target: { value: "438080.KS" },
    });
    fireEvent.change(getFieldControl<HTMLInputElement>("종목명"), {
      target: { value: "ACE 미국S&P500미국채혼합50액티브" },
    });
    fireEvent.change(getFieldControl<HTMLInputElement>("수량"), {
      target: { value: "2" },
    });
    fireEvent.change(getFieldControl<HTMLInputElement>("단가"), {
      target: { value: "16000" },
    });

    await waitFor(() => {
      expect(getFieldControl<HTMLInputElement>("금액").value).toBe("32000");
    });

    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    await waitFor(() => {
      expect(api.createInvestmentTransaction).toHaveBeenCalledTimes(1);
    });

    expect(api.createInvestmentTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        account_id: 10,
        type: "buy",
        asset_class: "bond_mixed",
        holding_id: null,
        symbol: "438080.KS",
        name: "ACE 미국S&P500미국채혼합50액티브",
        quantity: 2,
        price: 16000,
        amount: 32000,
        fee: 0,
        tax: 0,
      }),
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("매도 시 기존 bond_mixed 종목을 선택하면 자산 유형이 bond_mixed로 유지된다", async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();

    render(
      React.createElement(InvestmentTxFormModal, {
        open: true,
        onClose,
        onSaved,
        accountId: 10,
        accountMode: "investment",
      }),
    );

    await waitFor(() => {
      expect(api.getHoldings).toHaveBeenCalledWith(10);
    });

    fireEvent.change(getFieldControl<HTMLSelectElement>("유형"), {
      target: { value: "sell" },
    });

    await waitFor(() => {
      expect(screen.getByRole("option", { name: /ACE 미국S&P500미국채혼합50액티브/ })).toBeTruthy();
    });

    fireEvent.change(getFieldControl<HTMLSelectElement>("매도 종목"), {
      target: { value: "42" },
    });

    await waitFor(() => {
      expect(getFieldControl<HTMLSelectElement>("자산 유형").value).toBe("bond_mixed");
    });

    fireEvent.change(getFieldControl<HTMLInputElement>("수량"), {
      target: { value: "3" },
    });
    fireEvent.change(getFieldControl<HTMLInputElement>("단가"), {
      target: { value: "16500" },
    });

    await waitFor(() => {
      expect(getFieldControl<HTMLInputElement>("금액").value).toBe("49500");
    });

    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    await waitFor(() => {
      expect(api.createInvestmentTransaction).toHaveBeenCalledTimes(1);
    });

    expect(api.createInvestmentTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        account_id: 10,
        type: "sell",
        asset_class: "bond_mixed",
        holding_id: 42,
        symbol: "438080.KS",
        name: "ACE 미국S&P500미국채혼합50액티브",
        quantity: 3,
        price: 16500,
        amount: 49500,
        fee: 0,
        tax: 0,
      }),
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("기존 bond_mixed 매수 거래 수정 시 수량·단가·금액이 유지되어 저장된다", async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();

    const existingTx: InvestmentTransaction = {
      id: 99,
      account_id: 10,
      holding_id: 42,
      holding_name: "ACE 미국S&P500미국채혼합50액티브",
      holding_symbol: "438080.KS",
      type: "buy",
      transaction_date: "2026-12-01",
      quantity: "5",
      price: "15000",
      amount: "75000",
      fee: "0",
      tax: "0",
      memo: "정기 매수",
      created_at: "2026-12-01T00:00:00.000Z",
    };

    render(
      React.createElement(InvestmentTxFormModal, {
        open: true,
        onClose,
        onSaved,
        accountId: 10,
        accountMode: "investment",
        transaction: existingTx,
      }),
    );

    await waitFor(() => {
      expect(api.getHoldings).toHaveBeenCalledWith(10);
      expect(getFieldControl<HTMLInputElement>("수량").value).toBe("5");
      expect(getFieldControl<HTMLInputElement>("단가").value).toBe("15000");
      expect(getFieldControl<HTMLInputElement>("금액").value).toBe("75000");
    });

    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    await waitFor(() => {
      expect(api.updateInvestmentTransaction).toHaveBeenCalledTimes(1);
    });

    expect(api.updateInvestmentTransaction).toHaveBeenCalledWith(99, {
      transaction_date: "2026-12-01",
      quantity: 5,
      price: 15000,
      amount: 75000,
      fee: 0,
      tax: 0,
      memo: "정기 매수",
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
