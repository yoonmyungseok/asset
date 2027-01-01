// @vitest-environment jsdom
import { createElement as h, Fragment, StrictMode } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/lib/api/client";
import type { LedgerNarration, LedgerSummary } from "@/types/api";

vi.mock("next/link", () => ({
  default: ({ children }: { children: React.ReactNode }) =>
    h(Fragment, null, children),
}));

const searchParamsState: Record<string, string> = {};

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({
    get: (key: string) => searchParamsState[key] ?? null,
    toString: () => "",
  }),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/ledger/analysis",
}));

vi.mock("@/lib/api/client", () => ({
  api: {
    getLedgerSummary: vi.fn(),
    narrateLedgerMonth: vi.fn(),
    refreshDashboard: vi.fn(),
  },
}));

vi.mock("@/components/ledger/MonthNavigator", () => ({
  default: () => null,
}));
vi.mock("@/components/ledger/CategorySpendingBreakdown", () => ({
  default: () => null,
}));
vi.mock("@/components/ledger/DeficitResponseCard", () => ({
  default: () => null,
}));
vi.mock("@/components/ledger/SurplusRecommendationCard", () => ({
  default: () => null,
}));

import LedgerAnalysisPage from "@/app/ledger/analysis/page";

const summaryFixture: LedgerSummary = {
  period: { year: 2027, month: 1 },
  total_income: "11926",
  total_expense: "30948",
  reimbursement_out_total: "0",
  reimbursement_in_total: "0",
  net_expense: "30948",
  net_cashflow: "-19022",
  by_category: [],
  by_card: [],
  comparison: null,
};

const narrationFixture: LedgerNarration = {
  year: 2027,
  month: 1,
  text: "2027년 1월은 19,022원 적자입니다.",
  source: "template",
};

function mockSummary() {
  vi.mocked(api.getLedgerSummary).mockResolvedValue(summaryFixture);
}

function deferredNarration() {
  let resolve!: (value: LedgerNarration) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<LedgerNarration>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  vi.mocked(api.narrateLedgerMonth).mockReturnValue(promise);
  return { resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  delete searchParamsState.year;
  delete searchParamsState.month;
  mockSummary();
});

afterEach(() => {
  cleanup();
});

describe("ledger analysis auto narration", () => {
  it("auto-calls once on entry, shows skeleton, then renders summary", async () => {
    const { resolve } = deferredNarration();
    render(h(StrictMode, null, h(LedgerAnalysisPage)));

    await waitFor(() =>
      expect(vi.mocked(api.narrateLedgerMonth)).toHaveBeenCalledTimes(1),
    );
    expect(vi.mocked(api.narrateLedgerMonth)).toHaveBeenCalledWith(2027, 1);

    expect(
      await screen.findByLabelText("AI 요약 불러오는 중"),
    ).toBeTruthy();

    resolve(narrationFixture);
    expect(
      await screen.findByLabelText("이달의 가계부 한 문단 요약"),
    ).toBeTruthy();
    expect(await screen.findByText("다시 생성")).toBeTruthy();
    expect(vi.mocked(api.narrateLedgerMonth)).toHaveBeenCalledTimes(1);
  });

  it("re-calls automatically when the month changes", async () => {
    vi.mocked(api.narrateLedgerMonth).mockResolvedValue(narrationFixture);
    const view = render(h(LedgerAnalysisPage));

    await waitFor(() =>
      expect(vi.mocked(api.narrateLedgerMonth)).toHaveBeenCalledTimes(1),
    );

    searchParamsState.year = "2027";
    searchParamsState.month = "2";
    view.rerender(h(LedgerAnalysisPage));

    await waitFor(() =>
      expect(vi.mocked(api.narrateLedgerMonth)).toHaveBeenCalledTimes(2),
    );
    expect(vi.mocked(api.narrateLedgerMonth)).toHaveBeenLastCalledWith(2027, 2);
  });

  it("shows retry on failure and recovers on retry", async () => {
    const gate = deferredNarration();
    render(h(LedgerAnalysisPage));

    await waitFor(() =>
      expect(vi.mocked(api.narrateLedgerMonth)).toHaveBeenCalledTimes(1),
    );
    gate.reject(new Error("서버 오류"));

    const retry = await screen.findByRole("button", { name: "다시 시도" });
    expect(await screen.findByRole("alert")).toBeTruthy();

    vi.mocked(api.narrateLedgerMonth).mockResolvedValue(narrationFixture);
    fireEvent.click(retry);

    expect(
      await screen.findByLabelText("이달의 가계부 한 문단 요약"),
    ).toBeTruthy();
    expect(vi.mocked(api.narrateLedgerMonth)).toHaveBeenCalledTimes(2);
  });
});
