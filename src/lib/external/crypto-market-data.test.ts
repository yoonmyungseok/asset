import { afterEach, describe, expect, it, vi } from "vitest";

import { getCryptoQuote } from "./crypto-market-data";

afterEach(() => vi.unstubAllGlobals());

describe("암호화폐 원화 시세", () => {
  it.each([
    ["빗썸", "api.bithumb.com"],
    ["업비트", "api.upbit.com"],
  ])("%s의 해당 원화 마켓을 조회한다", async (exchange, host) => {
    // 응답 마켓과 가격이 요청한 자산에 일치하는지 확인한다.
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => [{ market: "KRW-BTC", trade_price: 12345 }] });
    vi.stubGlobal("fetch", fetchMock);
    expect((await getCryptoQuote(exchange, "btc")).toString()).toBe("12345");
    expect(fetchMock.mock.calls[0][0]).toContain(host);
    expect(fetchMock.mock.calls[0][0]).toContain("KRW-BTC");
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it("잘못된 거래소와 다른 마켓 응답을 거부한다", async () => {
    await expect(getCryptoQuote("알 수 없음", "BTC")).rejects.toThrow();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [{ market: "KRW-ETH", trade_price: 123 }] }));
    await expect(getCryptoQuote("빗썸", "BTC")).rejects.toThrow();
  });

  it("기동 웜업은 두 거래소를 한 번씩 두드리고 실패해도 끝나게 둔다", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ arrayBuffer: async () => new ArrayBuffer(0) });
    vi.stubGlobal("fetch", fetchMock);
    const { warmExchangeConnections } = await import("./crypto-market-data");

    await warmExchangeConnections(500);

    const urls = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(urls).toHaveLength(2);
    expect(urls.some((url) => url.includes("api.bithumb.com"))).toBe(true);
    expect(urls.some((url) => url.includes("api.upbit.com"))).toBe(true);
  }, 10000);

  it("웜업 중 매달림은 타임아웃에 수렴하고 예외를 던지지 않는다", async () => {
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
    const { warmExchangeConnections } = await import("./crypto-market-data");

    const started = Date.now();
    await warmExchangeConnections(400);
    expect(Date.now() - started).toBeLessThan(2000);
  }, 10000);

  it("응답 없는 거래소 호출은 공유 타임아웃에 수렴한다", async () => {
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
    await expect(getCryptoQuote("빗썸", "BTC", 400)).rejects.toThrow();
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(300);
    expect(elapsed).toBeLessThan(1900);
  }, 10000);
});
