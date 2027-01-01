import Decimal from "decimal.js";

// 콜드 커넥션 반복 실측 최대 약 3.6초에 지터 여유를 더한 값이다. 웜 연결은 수십 ms 수준이다.
export const CRYPTO_QUOTE_TIMEOUT_MS = 5000;

// 거래소를 명시적으로 제한해 잘못된 기관의 시세를 사용하지 않는다.
const EXCHANGE_URLS: Record<string, string> = {
  빗썸: "https://api.bithumb.com/v1/ticker",
  업비트: "https://api.upbit.com/v1/ticker",
};

/**
 * 서버 기동 시 거래소 호스트의 커넥션을 미리 맺는다. 첫 갱신의 콜드 커넥션
 * 지연(약 1.6~3.6초 실측)을 흡수하기 위한 것으로, 성공·실패와 무관하게
 * 조용히 끝나고 호출자를 기다리게 하지 않는다.
 */
export async function warmExchangeConnections(timeoutMs: number = CRYPTO_QUOTE_TIMEOUT_MS): Promise<void> {
  await Promise.allSettled(
    Object.values(EXCHANGE_URLS).map(async (baseUrl) => {
      try {
        const response = await fetch(`${baseUrl}?markets=KRW-BTC`, {
          signal: AbortSignal.timeout(timeoutMs),
        });
        await response.arrayBuffer();
      } catch {
        // 웜업 실패는 무시한다. 실제 조회가 자체 타임아웃으로 처리한다.
      }
    }),
  );
}

/** 거래소 공개 API에서 원화 마켓의 현재가를 조회한다. */
export async function getCryptoQuote(exchange: string | null, symbol: string, timeoutMs: number = CRYPTO_QUOTE_TIMEOUT_MS): Promise<Decimal> {
  const baseUrl = exchange ? EXCHANGE_URLS[exchange] : undefined;
  const normalized = symbol.trim().toUpperCase();
  if (!baseUrl || !/^[A-Z0-9]{1,20}$/.test(normalized)) {
    throw new Error("거래소 또는 코인 심볼이 올바르지 않습니다.");
  }
  const market = `KRW-${normalized}`;
  const response = await fetch(`${baseUrl}?markets=${encodeURIComponent(market)}`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error("암호화폐 시세 조회 실패");
  const data: unknown = await response.json();
  if (!Array.isArray(data) || data[0]?.market !== market || typeof data[0]?.trade_price !== "number") {
    throw new Error("암호화폐 시세 응답이 올바르지 않습니다.");
  }
  const price = new Decimal(data[0].trade_price);
  if (!price.isFinite() || !price.gt(0)) throw new Error("암호화폐 시세가 올바르지 않습니다.");
  return price;
}
