import { describe, expect, it } from "vitest";

import {
  assertSanitizedPayload,
  cardTypeAliasPrefix,
  createAliasMap,
  estimatePromptTokens,
  liabilityTypeAliasPrefix,
  readRedactNamesFromEnv,
  SanitizeViolationError,
  scanPayloadForViolations,
  toYearMonth,
} from "@/lib/ai/sanitize";
import { parseAiReportArgs } from "../../scripts/ai-asset-report";

describe("sanitize helpers", () => {
  it("creates sequential aliases per prefix", () => {
    const map = createAliasMap(
      [
        { id: 10, code: "ISA" },
        { id: 20, code: "DC_PENSION" },
        { id: 30, code: "ISA" },
      ],
      (item) => item.code,
    );
    expect(map.get(10)).toBe("ISA #1");
    expect(map.get(20)).toBe("DC_PENSION #1");
    expect(map.get(30)).toBe("ISA #2");
  });

  it("maps card and liability type prefixes to Korean labels", () => {
    expect(cardTypeAliasPrefix("credit")).toBe("신용카드");
    expect(cardTypeAliasPrefix("debit")).toBe("체크카드");
    expect(cardTypeAliasPrefix("prepaid")).toBe("선불카드");
    expect(liabilityTypeAliasPrefix("credit_card")).toBe("신용카드 부채");
    expect(liabilityTypeAliasPrefix("loan")).toBe("대출");
  });

  it("extracts YYYY-MM safely from Date or string", () => {
    expect(toYearMonth("2028-03-15")).toBe("2028-03");
    expect(toYearMonth(new Date("2029-11-01T00:00:00.000Z"))).toBe("2029-11");
    expect(toYearMonth("invalid")).toBeNull();
    expect(toYearMonth(null)).toBeNull();
  });

  it("parses AI_REDACT_NAMES comma-separated list", () => {
    expect(readRedactNamesFromEnv("홍길동, 김철수, A")).toEqual(["홍길동", "김철수"]);
    expect(readRedactNamesFromEnv("")).toEqual([]);
  });

  it("estimates token count from JSON length", () => {
    expect(estimatePromptTokens({ a: 1, b: "테스트" })).toBeGreaterThan(0);
  });
});

describe("assertSanitizedPayload — Fail-Closed 보안 가드", () => {
  it("passes clean sanitized payload with holdings and total_salary (G0-1)", () => {
    const cleanPayload = {
      schema_version: "1.0",
      report_type: "monthly",
      overview: {
        total_assets: "120000000",
        net_worth: "115000000",
      },
      accounts: [
        { alias: "DC_PENSION #1", account_type_code: "DC_PENSION", total_value: "50000000" },
        { alias: "ISA #1", account_type_code: "ISA", total_value: "20000000" },
      ],
      portfolio: {
        holdings: [
          {
            account_alias: "DC_PENSION #1",
            symbol: "438080",
            name: "ACE 미국S&P500미국채혼합50액티브",
            market_value: "25000000",
          },
          {
            account_alias: "ISA #1",
            symbol: "360750",
            name: "TIGER 미국S&P500",
            market_value: "20000000",
          },
        ],
      },
      tax: {
        total_salary: 65000000,
      },
    };

    expect(() =>
      assertSanitizedPayload(cleanPayload, {
        dbInstitutions: ["우리은행", "삼성증권"],
        dbAccountNames: ["우리은행 DC", "ISA"],
        dbCardNames: ["신한 Mr.Life"],
        dbCardLastFours: ["4321"],
        redactNames: ["홍길동"],
      }),
    ).not.toThrow();
  });

  it("blocks forbidden keys such as institution, merchant, memo, last_four, subscription_names", () => {
    const bad = {
      accounts: [{ alias: "ISA #1", institution: "우리은행" }],
      tx: [{ merchant: "스타벅스", memo: "커피" }],
      card: { last_four: "1234" },
      subscription_names: ["넷플릭스"],
    };
    const violations = scanPayloadForViolations(bad);
    const forbiddenKeys = violations.filter((v) => v.code === "FORBIDDEN_KEY");
    expect(forbiddenKeys.length).toBeGreaterThanOrEqual(5);
    expect(() => assertSanitizedPayload(bad)).toThrow(SanitizeViolationError);
  });

  it("blocks resident registration number (with and without hyphen)", () => {
    expect(() =>
      assertSanitizedPayload({ label: "900101-1234567" }),
    ).toThrow(SanitizeViolationError);
    expect(() =>
      assertSanitizedPayload({ label: "9001011234567" }),
    ).toThrow(SanitizeViolationError);
  });

  it("blocks account numbers and card numbers", () => {
    const cases = [
      { label: "110-123-456789" },
      { label: "1234-5678-9012-3456" },
      { label: "1002345678901" },
      { total_value: "01012345678" },
    ];
    for (const sample of cases) {
      const violations = scanPayloadForViolations(sample);
      expect(violations.some((v) => v.code === "ACCOUNT_OR_CARD_NUMBER_DETECTED")).toBe(true);
    }
  });

  it("allows large numeric amounts in amount fields without false positive", () => {
    const payload = {
      overview: {
        total_assets: "1234567890",
        net_worth: "1234567890",
      },
    };
    expect(scanPayloadForViolations(payload)).toHaveLength(0);
  });

  it("blocks API keys, PEM private keys, Bearer tokens, JWTs, and runtime secrets", () => {
    const samples = [
      { text: "AIzaSyD1234567890abcdefghijklmno" },
      { text: "-----BEGIN PRIVATE KEY-----\nabc" },
      { text: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" },
      { text: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature12345" },
    ];
    for (const sample of samples) {
      const violations = scanPayloadForViolations(sample);
      expect(violations.some((v) => v.code === "SECRET_OR_TOKEN_DETECTED")).toBe(true);
    }

    const runtimeSecretViolations = scanPayloadForViolations(
      { text: "leaked-my-super-secret-value" },
      { runtimeSecrets: ["my-super-secret-value"] },
    );
    expect(runtimeSecretViolations.some((v) => v.code === "SECRET_OR_TOKEN_DETECTED")).toBe(true);
  });

  it("blocks domestic financial institution names from static dictionary and DB context", () => {
    const fromDict = scanPayloadForViolations({ alias: "우리은행 주거래" });
    expect(fromDict.some((v) => v.code === "INSTITUTION_DETECTED")).toBe(true);

    const fromDb = scanPayloadForViolations(
      { alias: "미래에셋증권 ISA" },
      { dbInstitutions: ["미래에셋증권"] },
    );
    expect(fromDb.some((v) => v.code === "INSTITUTION_DETECTED")).toBe(true);
  });

  it("blocks raw DB account/card/liability names while avoiding false positives on generic system terms", () => {
    const leaked = scanPayloadForViolations(
      { accounts: [{ alias: "내 비상금 통장" }] },
      { dbAccountNames: ["내 비상금 통장"] },
    );
    expect(leaked.some((v) => v.code === "SENSITIVE_NAME_DETECTED")).toBe(true);

    // 계좌명이 표준 시스템 코드("ISA")와 동일하더라도 별칭("ISA #1")에 오탐이 나지 않아야 한다.
    const genericSafe = scanPayloadForViolations(
      { accounts: [{ alias: "ISA #1", account_type_code: "ISA" }] },
      { dbAccountNames: ["ISA"] },
    );
    expect(genericSafe).toHaveLength(0);
  });

  it("blocks card last_four in non-amount fields without false positive in amount fields", () => {
    const leaked = scanPayloadForViolations(
      { cards: [{ alias: "신용카드 9876" }] },
      { dbCardLastFours: ["9876"] },
    );
    expect(leaked.some((v) => v.code === "CARD_LAST_FOUR_DETECTED")).toBe(true);

    const amountSafe = scanPayloadForViolations(
      { overview: { total_assets: "19876000" } },
      { dbCardLastFours: ["9876"] },
    );
    expect(amountSafe).toHaveLength(0);
  });

  it("blocks real names configured via redactNames and never leaks raw secret in error message", () => {
    let caught: unknown;
    try {
      assertSanitizedPayload(
        { note: "홍길동 계좌 요약" },
        { redactNames: ["홍길동"] },
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(SanitizeViolationError);
    expect((caught as Error).message).not.toContain("홍길동");
    expect((caught as Error).message).toContain("REAL_NAME_DETECTED");
  });
});

describe("parseAiReportArgs", () => {
  it("parses valid --type, --month, --provider, --force, and --dry-run flags", () => {
    const parsed = parseAiReportArgs(
      ["--type", "portfolio", "--month", "2027-03", "--provider", "gemini", "--force", "--dry-run"],
      new Date("2027-01-01T09:00:00+09:00"),
    );
    expect(parsed).toEqual({
      reportType: "portfolio",
      year: 2027,
      month: 3,
      provider: "gemini",
      dryRun: true,
      force: true,
    });
  });

  it("rejects invalid --type, --provider, and --month arguments", () => {
    expect(() => parseAiReportArgs(["--type", "unknown", "--dry-run"])).toThrow();
    expect(() => parseAiReportArgs(["--provider", "openai"])).toThrow();
    expect(() => parseAiReportArgs(["--month", "2027-13", "--dry-run"])).toThrow();
  });
});
