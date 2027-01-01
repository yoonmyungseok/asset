import { afterEach, describe, expect, it, vi } from "vitest";
import Decimal from "decimal.js";

import {
  buildSymbolCandidates,
  extractKoreanCode,
  getQuote,
  MARKET_DATA_TIMEOUT_MS,
  normalizeSymbolQuery,
  parseDisplayPrice,
} from "@/lib/external/market-data";

describe("market data helpers", () => {
  it("strips trailing dot from symbol query", () => {
    expect(normalizeSymbolQuery("379780.")).toBe("379780");
  });

  it("normalizes market suffix casing", () => {
    expect(normalizeSymbolQuery("005930.ks")).toBe("005930.KS");
  });

  it("builds KS and KQ candidates for six digit codes", () => {
    expect(buildSymbolCandidates("379780")).toEqual(["379780.KS", "379780.KQ"]);
  });

  it("builds candidates for trailing dot input", () => {
    expect(buildSymbolCandidates("379780.")).toEqual(["379780.KS", "379780.KQ"]);
  });

  it("keeps explicit suffix candidates", () => {
    expect(buildSymbolCandidates("005930.KS")).toEqual(["005930.KS"]);
  });

  it("keeps alphanumeric six character codes", () => {
    expect(buildSymbolCandidates("0177R0")).toEqual(["0177R0"]);
  });

  it("normalizes alphanumeric symbol queries", () => {
    expect(normalizeSymbolQuery("0177R0")).toBe("0177R0");
    expect(normalizeSymbolQuery("0177R0.KS")).toBe("0177R0.KS");
  });

  it("extracts korean stock codes", () => {
    expect(extractKoreanCode("379780.KS")).toBe("379780");
    expect(extractKoreanCode("123456.KQ")).toBe("123456");
    expect(extractKoreanCode("0177R0")).toBe("0177R0");
    expect(extractKoreanCode("0177R0.KS")).toBe("0177R0");
    expect(extractKoreanCode("AAPL")).toBeNull();
  });

  it("parses naver display prices", () => {
    expect(parseDisplayPrice("22,610")?.toFixed()).toBe(new Decimal("22610").toFixed());
    expect(parseDisplayPrice("")).toBeNull();
  });
});

describe("market data fetch timeout", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hanging chart fetch settles at the timeout instead of hanging", async () => {
    vi.stubGlobal(
      "fetch",
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => {
              const error = new Error("The operation was aborted due to timeout");
              error.name = "TimeoutError";
              reject(error);
            },
            { once: true },
          );
        }),
    );

    const started = Date.now();
    await expect(getQuote("TIMEOUT-PROBE")).rejects.toThrow("시세 조회 실패");
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(MARKET_DATA_TIMEOUT_MS - 100);
    expect(elapsed).toBeLessThan(MARKET_DATA_TIMEOUT_MS + 1500);
  }, MARKET_DATA_TIMEOUT_MS + 10000);

  it("caller-provided timeout bounds a hanging chart fetch", async () => {
    vi.stubGlobal(
      "fetch",
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => {
              const error = new Error("aborted");
              error.name = "TimeoutError";
              reject(error);
            },
            { once: true },
          );
        }),
    );

    const started = Date.now();
    await expect(getQuote("TIMEOUT-PARAM", 300)).rejects.toThrow("시세 조회 실패");
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(200);
    expect(elapsed).toBeLessThan(1800);
  }, 10000);

  it("immediately failing chart fetch settles fast", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new Error("no network")));

    const started = Date.now();
    await expect(getQuote("TIMEOUT-FAST")).rejects.toThrow("시세 조회 실패");
    expect(Date.now() - started).toBeLessThan(1500);
  }, 10000);
});
