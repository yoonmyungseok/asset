/** @vitest-environment jsdom */
import { render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    React.createElement("a", { href, ...rest }, children),
}));

import AppLayout from "@/components/layout/AppLayout";
import { api } from "@/lib/api/client";
import type { DashboardOverview } from "@/types/api";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AppLayout net worth loading state", () => {
  it("renders '—' instead of 'NaN원' before dashboard overview resolves, then formats value", async () => {
    let resolveOverview: (value: DashboardOverview) => void = () => {};
    const pending = new Promise<DashboardOverview>((resolve) => {
      resolveOverview = resolve;
    });
    vi.spyOn(api, "getDashboardOverview").mockReturnValue(pending);

    render(
      React.createElement(
        AppLayout,
        { initializing: false },
        React.createElement("div", null, "content"),
      ),
    );

    expect(screen.queryByText(/NaN원/)).toBeNull();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(1);

    resolveOverview({
      net_worth: { net_worth: "12345678" },
    } as DashboardOverview);

    await waitFor(() => {
      expect(screen.getAllByText("12,345,678원").length).toBeGreaterThanOrEqual(1);
    });
  });
});
