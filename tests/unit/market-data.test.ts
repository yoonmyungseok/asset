import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";

import {
  buildSymbolCandidates,
  extractKoreanCode,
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
