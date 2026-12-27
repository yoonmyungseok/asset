import { afterEach, describe, expect, it, vi } from "vitest";

import { apiClient } from "../helpers/api-client";
import { getCategoryId } from "../helpers/seed-ids";

function padMonth(month: number) {
  return String(month).padStart(2, "0");
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ledger narration API (M3-6)", () => {
  it("narrates with the local loopback model only", async () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const foodParentId = await getCategoryId("식비");
    const foodLeafId = await getCategoryId("외식", "식비");

    const budgetRes = await apiClient.post("/api/v1/budgets", {
      json: { category_id: foodParentId, year, month, amount: 100000 },
    });
    expect(budgetRes.status).toBe(200);

    const expenseRes = await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: `${year}-${padMonth(month)}-15`,
        type: "expense",
        amount: 150000,
        category_id: foodLeafId,
      },
    });
    expect(expenseRes.status).toBe(201);

    const seen: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        seen.push({ url, body: JSON.parse(init.body as string) });
        return new Response(
          JSON.stringify({ message: { role: "assistant", content: "이번 달은 식비 초과로 적자입니다." } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const res = await apiClient.post("/api/v1/ledger-narration", { json: { year, month } });
    expect(res.status).toBe(200);
    const data = await res.json<{ year: number; month: number; text: string; source: string }>();
    expect(data.year).toBe(year);
    expect(data.month).toBe(month);
    expect(data.source).toBe("llm");
    expect(data.text).toContain("적자");

    // 네트워크 대상 확인: 루프백 1곳에만 호출하고 집계 외 필드를 보내지 않는다.
    expect(seen).toHaveLength(1);
    expect(new URL(seen[0].url).hostname).toBe("127.0.0.1");
    expect(seen[0].url.endsWith("/api/chat")).toBe(true);
    const bodyText = JSON.stringify(seen[0].body);
    expect(bodyText).not.toContain("merchant");
    expect(bodyText).not.toContain("account_id");
  });

  it("falls back to the template when the local model is down", async () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connect refused");
      }),
    );

    const res = await apiClient.post("/api/v1/ledger-narration", { json: { year, month } });
    expect(res.status).toBe(200);
    const data = await res.json<{ text: string; source: string }>();
    expect(data.source).toBe("template");
    expect(data.text.length).toBeGreaterThan(0);
  });

  it("rejects out-of-range months", async () => {
    const res = await apiClient.post("/api/v1/ledger-narration", {
      json: { year: 2027, month: 13 },
    });
    expect(res.status).toBe(422);
  });
});
