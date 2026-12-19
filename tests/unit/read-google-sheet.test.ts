import { generateKeyPairSync, verify } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Decimal from "decimal.js";
import { JWT as RealJWT } from "google-auth-library";
import { google } from "googleapis";
import { describe, expect, it, vi } from "vitest";
import { createReader, readPortfolio, REVIEW_MESSAGE, runCli, verifyTarget } from "../../scripts/read-google-sheet.mjs";
import { sheetTime } from "../../scripts/account-sheet-data.mjs";
import { validateChildOutput } from "../../scripts/account-sheet-contract.mjs";

type Row = (string | number | null)[];
type Book = Record<string, Row[]>;
const date = "2024-03-01";
const time = date + " 12:00:00";
const dailyHeader = [
  "날짜", "ISA 평가금액", "ISA 투자원금", "ISA 평가손익", "ISA 수익률(%)", "ISA 예수금",
  "DC 평가금액", "DC 투자원금", "DC 평가손익", "DC 수익률(%)", "DC 예수금",
  "합계 평가금액", "합계 투자원금", "합계 평가손익", "합계 수익률(%)", "갱신시각",
];
const accountHeader = ["계좌구분", "계좌명", "금융사", "예수금(KRW)", "투자원금(KRW)", "평가금액(KRW)", "평가손익(KRW)", "수익률(%)"];
const holdingHeader = ["계좌", "종목명", "티커", "보유수량", "평단가(KRW)", "현재가(KRW)", "투자원금(KRW)", "평가금액(KRW)", "평가손익(KRW)", "수익률(%)", "비중(%)", "시트 탭명"];

function detail(type: string, ticker: string, price: number, rate: number): Row[] {
  return [
    [`📈 ${type} - 모형${ticker} (${ticker})`],
    ["최종 갱신시각", time, "", "보유 상태", "보유 중"],
    ["총 보유수량", 1, "", "평균 매수가(KRW)", 100],
    ["현재 시장가(KRW)", price, "", "총 매수원금(KRW)", 100],
    ["현재 평가금액(KRW)", price, "", "평가 손익(KRW)", price - 100, rate],
    [], ["[일별 시세 및 손익 히스토리]"],
    ["기록 날짜", "현재가(KRW)", "평가금액(KRW)", "평가손익(KRW)", "수익률(%)", "갱신 시각"],
    [date, price, price, price - 100, rate, time],
  ];
}

// 임의 단위로 구성한 합성 데이터. 계좌별 행과 유형별 일일 합계를 의도적으로 분리한다.
function fixture(): Book {
  return {
    Summary: [
      ["요약"], ["최종 동기화 시각", time, "", "총 보유 종목수", 2], [], [], [],
      ["[계좌별 요약]"], accountHeader.slice(),
      ["중개형 ISA", "가", "", 20, 120, 140, 20, "16.67%"],
      ["DC퇴직연금", "나", "기관", 0, 100, 90, -10, -0.1],
      ["중개형 ISA", "다", "", 60, 60, 60, 0, 0],
      [], ["[종목별 상세 요약]"], holdingHeader.slice(),
      ["ISA", "모형A", "A", 1, 100, 120, 100, 120, 20, 0.2, 0.4138, "현재'탭"],
      ["DC", "모형B", "B", 1, 100, 90, 100, 90, -10, -0.1, 0.3103, "DC_B"],
    ],
    Daily_Summary: [
      dailyHeader.slice(),
      [date, 200, 180, 20, 11.11, 80, 90, 100, -10, -10, 0, 290, 280, 10, 3.57, time],
    ],
    "현재'탭": detail("ISA", "A", 120, 0.2),
    DC_B: detail("DC", "B", 90, -0.1),
    ISA_SOLD: detail("ISA", "SOLD", 100, 0),
  };
}

function mockRead(book: Book, after?: Row[]) {
  let reads = 0;
  return vi.fn(async (ranges: string[]) => ranges.map(range => {
    const [, name, columns] = /^'(.*)'!(.*)$/.exec(range)!;
    if (name === "Summary" && reads++ && after) return after;
    const rows = book[name.replaceAll("''", "'")];
    if (!rows) throw new Error("요청하지 않은 탭");
    if (name !== "Daily_Summary") return rows;
    if (columns === "A1:P1") return [rows[0]];
    const [start, end] = ({ "A2:A": [0, 1], "B2:F": [1, 6], "G2:K": [6, 11], "P2:P": [15, 16] } as Record<string, number[]>)[columns];
    return rows.slice(1).map(row => row.slice(start, end));
  }));
}

describe("계좌 필터와 합계", () => {
  it("동적 헤더, 복수 계좌, 예수금 포함 합계와 두 비중을 구분한다", async () => {
    const read = mockRead(fixture());
    const result = await readPortfolio("ISA", read);
    expect(result.integrity).toMatchObject({ status: "checks_passed", atomicityGuaranteed: false });
    expect(result.accounts).toHaveLength(2);
    expect(result.accounts[0].profitRate).toBe(16.67);
    expect(result.totals).toEqual({
      totalValue: 200, investedCost: 180, profitLoss: 20, profitRate: 11.11111111, cashBalance: 80, cashWeightPct: 40,
    });
    expect(result.holdings).toHaveLength(1);
    expect(result.holdings[0]).toMatchObject({
      portfolioWeightPct: 41.38, accountTypeWeightPct: 60, profitRate: 20,
      detail: { profitRate: 20, history: [{ profitRate: 20 }] },
    });
    expect(result.latestDaily).toMatchObject({ totalValue: 200, profitRate: 11.11 });
    expect(read.mock.calls.flat(2)).toEqual([
      "'Summary'!A:L", "'Daily_Summary'!A1:P1", "'Daily_Summary'!A2:A", "'Daily_Summary'!B2:F",
      "'Daily_Summary'!P2:P", "'현재''탭'!A:F", "'Summary'!A:L",
    ]);
    expect(JSON.stringify(result)).not.toMatch(/모형B|DC_B|SOLD/);
  });

  it("DC만 선택하며 손실과 예수금 0을 보존한다", async () => {
    const result = await readPortfolio("DC", mockRead(fixture()));
    expect(result.integrity.status).toBe("checks_passed");
    expect(result.accounts).toMatchObject([{ name: "나", cashBalance: 0, profitRate: -10 }]);
    expect(result.latestDaily).toMatchObject({ cashBalance: 0, totalValue: 90, profitRate: -10 });
    expect(result.holdings).toMatchObject([{ symbol: "B", accountTypeWeightPct: 100, portfolioWeightPct: 31.03 }]);
    expect(result.totals).toEqual({
      totalValue: 90, investedCost: 100, profitLoss: -10, profitRate: -10, cashBalance: 0, cashWeightPct: 0,
    });
    expect(result.missing).toEqual([]);
    expect(JSON.stringify(result)).not.toContain("모형A");
  });

  it("현금만 남은 계좌는 과거 탭을 읽지 않는다", async () => {
    const book = fixture();
    book.Summary.pop();
    book.Summary[1][4] = 1;
    book.Summary[8].splice(3, 5, 20, 20, 20, 0, 0);
    book.Daily_Summary[1].splice(6, 5, 20, 20, 0, 0, 20);
    const read = mockRead(book);
    const result = await readPortfolio("DC", read);
    expect(result.integrity.status).toBe("checks_passed");
    expect(result.holdings).toEqual([]);
    expect(result.totals.totalValue).toBe(20);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("수량이 0인 잔여 행은 보유 종목이나 탭 조회에 넣지 않는다", async () => {
    const book = fixture();
    book.Summary.push(["ISA", "과거", "SOLD", 0, 0, 0, 0, 0, 0, 0, 0, "ISA_SOLD"]);
    const read = mockRead(book);
    const report = await readPortfolio("ISA", read);
    expect(report.holdings).toHaveLength(1);
    expect(read.mock.calls.flat(2)).not.toContain("'ISA_SOLD'!A:F");
    expect(report.integrity.status).toBe("needs_review");
  });

  it.each(["ISA", "DC"])("같은 탭명을 공유하는 %s 행이 있으면 상세를 적용하지 않는다", async type => {
    const book = fixture();
    book.Summary[14][0] = type;
    book.Summary[14][11] = "현재'탭";
    const read = mockRead(book);
    const result = await readPortfolio("ISA", read);
    expect(result.holdings.map((h: { detail: unknown }) => h.detail)).toEqual(type === "ISA" ? [null, null] : [null]);
    expect(result.warnings).toContainEqual({ code: "TAB_COLLISION", tabName: "현재'탭" });
    expect(read).toHaveBeenCalledTimes(3);
  });

  it.each([["", "empty"], [null, "missing"]])("예수금 %s을 0으로 바꾸지 않는다", async (value, reason) => {
    const book = fixture();
    book.Summary[8][3] = value;
    const result = await readPortfolio("DC", mockRead(book));
    expect(result.totals.cashBalance).toBeNull();
    expect(result.missing).toContainEqual({ path: "Summary[9].cashBalance", reason });
    expect(result.integrity.status).toBe("needs_review");
  });

  it("반올림 범위는 허용하고 합계 오류는 경고한다", async () => {
    const book = fixture();
    book.Summary[7][5] = 141;
    expect((await readPortfolio("ISA", mockRead(book))).integrity.status).toBe("checks_passed");
    book.Summary[7][5] = 151;
    const result = await readPortfolio("ISA", mockRead(book));
    expect(result.warnings).toContainEqual(expect.objectContaining({ path: "totals.totalValue" }));
    expect(result.integrity.status).toBe("needs_review");
  });

  it("복수 계좌에서도 금액과 맞지 않는 개별·일별 수익률을 식별한다", async () => {
    const book = fixture();
    book.Summary[7][7] = 0.02;
    book.Daily_Summary[1][4] = 0.1111;
    const report = await readPortfolio("ISA", mockRead(book));
    expect(report.integrity.status).toBe("needs_review");
    expect(report.warnings).toEqual(expect.arrayContaining([
      { code: "RATE_MISMATCH", path: "accounts[0].profitRate" },
      { code: "RATE_MISMATCH", path: "Daily_Summary.latest.profitRate" },
    ]));
  });

  it("숫자 티커의 선행 0은 탭명과 제목 양쪽에서 확인할 때만 보존한다", async () => {
    const book = fixture();
    book.Summary[14][2] = 42;
    book.Summary[14][11] = "DC_000042";
    book.DC_000042 = book.DC_B;
    book.DC_000042[0][0] = "📈 DC - 모형B (000042)";
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.integrity.status).toBe("checks_passed");
    expect(report.holdings[0].symbol).toBe("000042");
    book.DC_000042[0][0] = "📈 DC - 모형B (000043)";
    const invalid = await readPortfolio("DC", mockRead(book));
    expect(invalid.holdings[0]).toMatchObject({ symbol: "42", detail: null });
    expect(invalid.integrity.status).toBe("needs_review");
  });

  it("자산이 0인 계좌와 요청한 계좌가 없는 경우를 구분한다", async () => {
    const book = fixture();
    book.Summary.pop();
    book.Summary[1][4] = 1;
    book.Summary[8].splice(3, 5, 0, 0, 0, 0, 0);
    book.Daily_Summary[1].splice(6, 5, 0, 0, 0, 0, 0);
    const empty = await readPortfolio("DC", mockRead(book));
    expect(empty.integrity.status).toBe("checks_passed");
    expect(empty.totals).toMatchObject({ totalValue: 0, cashBalance: 0, cashWeightPct: null });
    book.Summary.splice(8, 1);
    const missing = await readPortfolio("DC", mockRead(book));
    expect(missing.totals.totalValue).toBeNull();
    expect(missing.warnings).toContainEqual({ code: "ACCOUNT_NOT_FOUND" });
  });

  it("대소문자만 다른 탭명도 모호한 연결로 보고 상세 조회를 보류한다", async () => {
    const book = fixture();
    book.Summary[13][11] = "dc_b";
    const read = mockRead(book);
    const report = await readPortfolio("DC", read);
    expect(report.warnings).toContainEqual({ code: "TAB_COLLISION", tabName: "DC_B" });
    expect(report.holdings[0].detail).toBeNull();
    expect(read).toHaveBeenCalledTimes(3);
  });
});

function validateSynthetic(report: unknown, code: 0 | 2) {
  return validateChildOutput({
    account: "DC", code, stdout: Buffer.from(JSON.stringify(report)),
    stderr: Buffer.from(code === 2 ? REVIEW_MESSAGE : ""),
  });
}

describe("문자열 셀과 원본 비중", () => {
  it.each([
    ["문자", "문자"], [42, "42"], ["000042", "000042"], ["1.25", "1.25"],
    [Number.MAX_SAFE_INTEGER, "9007199254740991"],
    [1.25, null], [NaN, null], [Infinity, null], [-Infinity, null], [2 ** 53, null],
    [null, null], ["", null],
  ] as const)("문자열 필드에 %s가 들어가도 숫자나 예외를 반환하지 않는다", async (value, expected) => {
    const book = fixture();
    book.Summary[8][1] = book.Summary[8][2] = value;
    book.Summary[14][1] = book.Summary[14][2] = book.Summary[14][11] = value;
    if (typeof value === "string" && value) {
      book[value] = book.DC_B;
      book[value][0][0] = "📈 DC - " + value + " (" + value + ")";
    }
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.accounts[0]).toMatchObject({ name: expected, institution: expected });
    expect(report.holdings[0]).toMatchObject({ name: expected, symbol: expected, tabName: expected });
    const paths = ["Summary[9].name", "Summary[15].name", "Summary[15].symbol", "Summary[15].tabName"];
    const blank = value === null || value === "";
    expect(report.missing).toEqual(blank ? paths.map(path => ({ path, reason: value === null ? "missing" : "empty" })) : []);
    const invalid = expected === null && !blank;
    if (invalid) paths.splice(1, 0, "Summary[9].institution");
    const noTab = expected === null || typeof value === "number";
    expect(report.warnings).toEqual([
      ...(invalid ? paths.map(path => ({ code: "INVALID_CELL", path })) : []),
      ...(noTab ? [{ code: "INVALID_TAB", tabName: expected }] : []),
    ]);
    expect(validateSynthetic(report, noTab ? 2 : 0).exitCode).toBe(noTab ? 2 : 0);
  });

  it("정수와 문자열 탭명이 같으면 양쪽 모두 상세 조회를 보류한다", async () => {
    const book = fixture();
    book.Summary[14][11] = 42;
    book.Summary.push([...book.Summary[14].slice(0, 11), "42"]);
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.holdings).toMatchObject([{ detail: null }, { detail: null }]);
    expect(report.warnings).toContainEqual({ code: "TAB_COLLISION", tabName: "42" });
    expect(validateSynthetic(report, 2).exitCode).toBe(2);
  });

  // 예금 100원에 이자 0.40원이 붙어도 합산 분모는 100원으로 반올림될 수 있다.
  it.each([[0, 0], ["41.38%", 41.38], [1, 100], [1.004, 100.4], [null, null]] as const)(
    "포트폴리오 비중 %s의 원본 단위와 빈 셀을 보존한다", async (value, expected) => {
      const book = fixture();
      book.Summary[14][10] = value;
      const report = await readPortfolio("DC", mockRead(book));
      expect(report.holdings[0].portfolioWeightPct).toBe(expected);
      expect(report.missing).toEqual(value === null ? [{ path: "Summary[15].portfolioWeightPct", reason: "missing" }] : []);
      expect(validateSynthetic(report, value === null ? 2 : 0).exitCode).toBe(value === null ? 2 : 0);
    });
});

describe("원천 내보내기 자릿수", () => {
  it.each([
    [100, 100, 0, 0.001, 0, ["profitRate"]],
    [100.1, 100, 0, 0, 0, ["totalValue"]],
    [101, 100, 1, 1.001, 0, ["profitRate"]],
    [100.5, 100, 0.5, 0.5, 0, ["totalValue", "profitLoss"]],
    [100, 100.1, 0, 0, 0.1, ["investedCost", "cashBalance"]],
  ] as const)("과거 일별 원천의 정밀도 위반과 경고 삭제를 식별한다 (%#)", async (v, c, p, r, cash, fields) => {
    const book = fixture();
    book.Daily_Summary.push(["2024-02-29", 0, 0, 0, 0, 0, v, c, p, r, cash, 0, 0, 0, 0, time]);
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.warnings).toEqual(fields.map(key => key === "profitRate"
      ? { code: "RATE_MISMATCH", path: "dailyHistory[0].profitRate" }
      : { code: "VALUE_MISMATCH", path: "dailyHistory[0]." + key, tolerance: 0 }));
    const result = validateSynthetic(report, 2);
    expect(result.exitCode).toBe(2);
    expect(result.output).not.toHaveProperty("data");
    report.warnings.pop();
    if (!report.warnings.length) report.integrity.status = "checks_passed";
    expect(validateSynthetic(report, report.warnings.length ? 2 : 0).exitCode).toBe(3);
  });

  it.each([
    ["Summary", 8, 3, 0.1, "Summary[9].cashBalance"],
    ["Summary", 8, 7, "-10.001%", "Summary[9].profitRate"],
    ["Summary", 14, 4, 100.1, "Summary[15].avgCostPrice"],
    ["Summary", 14, 6, 100.5, "Summary[15].costBasis"],
    ["Summary", 14, 9, -0.100000000001, "Summary[15].profitRate"],
    ["Summary", 14, 10, "31.03000000000000001%", "Summary[15].portfolioWeightPct"],
    ["DC_B", 3, 1, 90.1, "DC_B.currentPrice"],
    ["DC_B", 4, 1, 90.1, "DC_B.marketValue"],
    ["DC_B", 4, 4, -10.1, "DC_B.profitLoss"],
    ["DC_B", 4, 5, -0.10001, "DC_B.profitRate"],
  ] as const)("%s 원천 %s행 %s열의 자릿수를 확인한다", async (tab, row, column, value, path) => {
    const book = fixture();
    book[tab][row][column] = value;
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.warnings).toContainEqual({ code: "INVALID_CELL", path });
    expect(validateSynthetic(report, 2).exitCode).toBe(2);
    report.warnings = report.warnings.filter((w: { code: string }) => w.code !== "INVALID_CELL");
    if (!report.warnings.length) report.integrity.status = "checks_passed";
    expect(validateSynthetic(report, report.warnings.length ? 2 : 0).exitCode).toBe(3);
  });

  it("종목 과거 이력의 원 단위와 수익률 정밀도를 독립적으로 다시 확인한다", async () => {
    const book = fixture();
    book.DC_B.push(["2024-02-29", 90.1, 90.2, -9.8, "-9.801%", time]);
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.warnings).toEqual([
      { code: "VALUE_MISMATCH", path: "DC_B.history[0].currentPrice", tolerance: 0 },
      { code: "VALUE_MISMATCH", path: "DC_B.history[0].marketValue", tolerance: 0 },
      { code: "VALUE_MISMATCH", path: "DC_B.history[0].profitLoss", tolerance: 0 },
      { code: "RATE_MISMATCH", path: "DC_B.history[0].profitRate" },
    ]);
    expect(validateSynthetic(report, 2).exitCode).toBe(2);
    report.warnings.shift();
    expect(validateSynthetic(report, 2).exitCode).toBe(3);
  });

  it("같은 날짜에서 대체된 행의 잘못된 자릿수도 경고한다", async () => {
    const book = fixture();
    const earlier = book.Daily_Summary[1].slice();
    earlier[9] = -10.001;
    earlier[15] = date + " 11:00:00";
    book.Daily_Summary.push(earlier);
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.warnings).toEqual([{ code: "INVALID_CELL", path: "Daily_Summary[3].profitRate" }]);
    expect(validateSynthetic(report, 2).exitCode).toBe(2);
  });

  it("비율의 부동소수점 변환, 끝자리 0, 소수 수량과 재계산 비중을 보존한다", async () => {
    const book = fixture();
    book.Summary[14][3] = book.DC_B[2][1] = 1.2345;
    book.Summary[14][10] = 0.0029;
    book.DC_B[4][5] = "-10.000%";
    book.DC_B.push(["2024-02-29", 99, 99, -1, -0.0029, time]);
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.holdings[0]).toMatchObject({ quantity: 1.2345, portfolioWeightPct: 0.29 });
    expect(report.holdings[0].detail.history[0].profitRate).toBe(-0.29);
    expect(validateSynthetic(report, 0).exitCode).toBe(0);
    const multi = await readPortfolio("ISA", mockRead(book));
    expect(multi.totals.profitRate).toBe(11.11111111);
    expect(validateChildOutput({ account: "ISA", code: 0, stdout: Buffer.from(JSON.stringify(multi)),
      stderr: Buffer.alloc(0) }).exitCode).toBe(0);
  });
});

describe("동일 원금·손익의 반올림 가능성", () => {
  it("20자리 연산에서 겹치던 대형 금액 경계를 독립 정수 비교로 구분한다", async () => {
    const precision = Decimal.precision;
    const cost = 2999850007500000n;
    const profit = 3000000000000374n;
    // 원금 하한과 손익 상한 바로 아래의 실제 값으로 100.005% 이상임을 보인다.
    // 손익을 1원 줄이면 열린 상한 자체가 100.005%에 못 미친다.
    const unit = 100000n;
    const x = cost * unit - unit / 2n;
    const p = profit * unit + unit / 2n - 1n;
    expect((x + p + unit / 2n) / unit).toBe(5999850007500374n);
    expect(20000n * p >= 20001n * x && 20000n * p < 20003n * x).toBe(true);
    expect(20000n * (p + 1n - unit) < 20001n * x).toBe(true);
    for (const delta of [0n, -1n]) {
      const book = fixture();
      book.Daily_Summary.push(["2024-02-29", 0, 0, 0, 0, 0, Number(cost + profit + delta), Number(cost),
        Number(profit + delta), 100.01, 0, 0, 0, 0, 0, time]);
      const report = await readPortfolio("DC", mockRead(book));
      expect(report.warnings).toEqual(delta === 0n ? [] : [{ code: "RATE_MISMATCH", path: "dailyHistory[0].profitRate" }]);
      expect(validateSynthetic(report, delta === 0n ? 0 : 2).exitCode).toBe(delta === 0n ? 0 : 2);
    }
    expect(Decimal.precision).toBe(precision);
  });

  it.each([
    [10001, 10000, 0, -0.01, false], [9999, 10000, 0, 0.01, false],
    [2, 1, 0, -50, false], [1, 2, 0, 25, false],
    [2, 1, 0, 60, false], [1, 2, 0, -40, false],
    [120, 100, 20, 20, true], [90, 100, -10, -10, true], [100, 100, 0, 0, true],
    [0, 0, 0, 0, true], [1, 0, 1, 0, true], [0, 0, 0, 50, true],
    // 평가액이 손익보다 크면 표시 원금이 0이어도 원본 원금은 양수다.
    [2, 0, 1, 0, false], [1, 0, 0, 0, true],
    // 원금 1.1, 손익 0.44 또는 원금 1.6, 손익 -0.32
    [2, 1, 0, 40, true], [1, 2, 0, -20, true],
    [10001, 10000, 0, 0, true], [9999, 10000, 0, -0.01, true],
    // 손익 ±0.5원과 수익률 ±0.005%의 경계
    [10001, 10000, 1, 0.01, true], [10000, 10000, -1, -0.01, true],
  ] as const)("과거 평가액 %s, 원금 %s, 손익 %s, 수익률 %s%%", async (value, cost, profit, rate, possible) => {
    const book = fixture();
    const past = book.Daily_Summary[1].slice();
    past[0] = "2023-12-31";
    past.splice(6, 5, value, cost, profit, rate, 0);
    book.Daily_Summary.push(past);
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.latestDaily).toMatchObject({ totalValue: 90, investedCost: 100, profitLoss: -10, profitRate: -10 });
    expect(report.warnings).toEqual(possible ? [] : [{ code: "RATE_MISMATCH", path: "dailyHistory[0].profitRate" }]);
    expect(validateSynthetic(report, possible ? 0 : 2).exitCode).toBe(possible ? 0 : 2);
    if (!possible) {
      report.warnings = [];
      report.integrity.status = "checks_passed";
      expect(validateSynthetic(report, 0)).toMatchObject({
        exitCode: 3, output: { status: "VALIDATION_ERROR", validationCode: "INTEGRITY_MISMATCH" },
      });
    }
  });

  it("62일 전체와 계좌·종목·최신 일별 기록을 같은 기준으로 검사한다", async () => {
    const book = fixture();
    book.Summary[8].splice(3, 5, 0, 1, 2, 0, "-50%");
    book.Summary[14].splice(4, 6, 1, 2, 1, 2, 0, "-50%");
    book.DC_B = detail("DC", "B", 2, -0.5);
    book.DC_B[2][4] = book.DC_B[3][4] = 1;
    book.DC_B[4][4] = book.DC_B[8][3] = 0;
    book.Daily_Summary.length = 1;
    for (let i = 0; i < 62; i++) {
      book.Daily_Summary.push([45352 - i, 0, 0, 0, 0, 0, 2, 1, 0, -50, 0, 0, 0, 0, 0, time]);
    }
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.dailyHistory).toHaveLength(62);
    const paths = ["accounts[0].profitRate", "holdings[0].profitRate",
      ...Array.from({ length: 61 }, (_, i) => "dailyHistory[" + i + "].profitRate"), "Daily_Summary.latest.profitRate"];
    expect(report.warnings).toEqual(paths.map(path => ({ code: "RATE_MISMATCH", path })));
    expect(validateSynthetic(report, 2).exitCode).toBe(2);
    report.warnings.splice(31, 1);
    expect(validateSynthetic(report, 2).exitCode).toBe(3);
  });
});

describe("이력과 동기화", () => {
  it.each(["ISA", "DC"])("%s 원본 열에서 과거 손상과 구간 밖 진단을 함께 보존한다", async account => {
    const book = fixture();
    const old = book.Daily_Summary[1].slice();
    old[0] = "2023-12-30";
    old[15] = date + " 13:00:00";
    const damaged = book.Daily_Summary[1].slice();
    damaged[0] = "2023-12-31";
    damaged.splice(account === "ISA" ? 1 : 6, 5, 90, 100, 0, -10, 0);
    book.Daily_Summary.push(old, damaged);
    const out = vi.fn();
    const err = vi.fn();
    const code = await runCli(["--account", account], async () => mockRead(book), out, err);
    expect(code).toBe(2);
    expect(out.mock.calls[0][0]).not.toContain("2023-12-30");
    const result = validateChildOutput({
      account, code, verifyOnly: true, stdout: Buffer.from(out.mock.calls[0][0]), stderr: Buffer.from(err.mock.calls[0][0]),
    });
    expect(result).toEqual({ exitCode: 2, output: {
      status: "NEEDS_REVIEW", account, childExitCode: 2, missingReasons: [],
      warningCodes: ["ARCHIVED_DAILY_OUT_OF_SYNC", "VALUE_MISMATCH", "RATE_MISMATCH"],
      verification: {
        contractPassed: true, integrityStatus: "needs_review", atomicityGuaranteed: false,
        warningCount: 3, missingCount: 0, elapsedMs: expect.any(Number),
      },
    } });
  });

  it("시리얼을 KST 그대로 변환하고 잘못된 날짜는 거부한다", async () => {
    expect(sheetTime(45352 + 1 / 86400)).toBe("2024-03-01T00:00:01+09:00");
    expect(sheetTime(45352.5)).toBe("2024-03-01T12:00:00+09:00");
    expect(sheetTime("2024-02-30", true)).toBeNull();
    expect(sheetTime("2024-03-01 24:00:00")).toBeNull();
    const book = fixture();
    book.Summary[1][1] = 45352.5;
    book.Daily_Summary[1][0] = 45352;
    book.Daily_Summary[1][15] = 45352.5;
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.syncedAt).toEqual("2024-03-01T12:00:00+09:00");
    expect(report.integrity.status).toBe("checks_passed");
  });

  it("같은 초의 다른 시각을 구분하고 빈 시각과 잘린 행을 명시한다", async () => {
    const book = fixture();
    book.DC_B[1][1] = 45352.5 + 0.125 / 86400;
    book.DC_B.push(["2024-02-29", 0, 0, 0, 0, ""]);
    book.Daily_Summary.push(["2024-02-29", 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.holdings[0].detail.updatedAt).toBe("2024-03-01T12:00:00.125+09:00");
    expect(report.warnings).toContainEqual({ code: "HOLDING_OUT_OF_SYNC", tabName: "DC_B" });
    expect(report.missing).toEqual(expect.arrayContaining([
      { path: "Daily_Summary[3].updatedAt", reason: "missing" },
      { path: "DC_B[10].updatedAt", reason: "empty" },
    ]));
  });

  it("동기화 중 Summary가 지워지면 불완전한 조회로 표시한다", async () => {
    const report = await readPortfolio("ISA", mockRead(fixture(), []));
    expect(report.integrity).toMatchObject({
      status: "needs_review", summaryUnchanged: false, syncedAtAfter: null,
    });
  });

  it("순서가 뒤섞인 날짜와 갱신시각을 비교하고 양쪽 이력을 62일로 제한한다", async () => {
    const book = fixture();
    for (const [day, hour] of [["2023-12-31", "11"], [date, "09"], ["2023-12-30", "13"], ["2024-02-29", "15"]]) {
      const stamp = day + " " + hour + ":00:00";
      book.Daily_Summary.push([day, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, stamp]);
      book.DC_B.push([day, 0, 0, 0, 0, stamp]);
    }
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.period).toEqual({ from: "2023-12-31", to: date, days: 62 });
    expect(report.latestDaily?.totalValue).toBe(90);
    expect(report.dailyHistory).toHaveLength(3);
    expect(report.holdings[0].detail.history).toHaveLength(3);
    expect(report.holdings[0].detail.history.at(-1).marketValue).toBe(90);
    expect(report.integrity.status).toBe("checks_passed");
  });

  it("더 늦은 불완전한 행은 누락으로 보고하고 최근 유효 행을 보존한다", async () => {
    const book = fixture();
    const partial = book.Daily_Summary[1].slice();
    partial[15] = date + " 13:00:00";
    partial[6] = "";
    book.Daily_Summary.push(partial);
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.latestDaily?.updatedAt).toBe(report.syncedAt);
    expect(report.missing).toContainEqual({ path: "Daily_Summary[3].totalValue", reason: "empty" });
    expect(report.integrity.status).toBe("needs_review");
  });

  it("최근 구간 밖의 마지막 일별 기록은 이력과 분리하고 동기화 경고를 낸다", async () => {
    const book = fixture();
    book.Daily_Summary[1][0] = "2023-06-30";
    book.Daily_Summary[1][15] = "2023-06-30 10:00:00";
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.dailyHistory).toEqual([]);
    expect(report.latestDaily?.date).toBe("2023-06-30");
    expect(report.warnings).toContainEqual({ code: "HISTORY_OUT_OF_SYNC", tabName: "Daily_Summary" });
  });

  it("갱신시각이 잘못됐거나 상세 탭의 종목이 다르면 정상으로 간주하지 않는다", async () => {
    const book = fixture();
    book.Daily_Summary[1][15] = "2024-02-30 12:00:00";
    book.DC_B[0][0] = "다른 종목";
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.holdings[0].detail).toBeNull();
    expect(report.latestDaily).toBeNull();
    expect(report.integrity.status).toBe("needs_review");
  });

  it("동일 시각의 충돌이나 잘못된 헤더를 정상 최신값으로 채택하지 않는다", async () => {
    const book = fixture();
    const duplicate = book.Daily_Summary[1].slice();
    duplicate[6] = 99;
    book.Daily_Summary.push(duplicate);
    const result = await readPortfolio("DC", mockRead(book));
    expect(result.latestDaily).toBeNull();
    expect(result.warnings).toContainEqual(expect.objectContaining({ code: "HISTORY_CONFLICT" }));
    book.Daily_Summary[0][1] = "잘못된 열";
    const invalid = await readPortfolio("DC", mockRead(book));
    expect(invalid.dailyHistory).toEqual([]);
    expect(invalid.warnings).toContainEqual({ code: "INVALID_DAILY_HEADER" });
  });

  it.each([[1, 1], [14, 11], [8, 3]])("조회 중 Summary 변경 감지 (%i, %i)", async (row, col) => {
    const book = fixture();
    const after = structuredClone(book.Summary);
    after[row][col] = row === 1 ? date + " 12:01:00" : "변경";
    const report = await readPortfolio("DC", mockRead(book, after));
    expect(report.integrity).toMatchObject({ status: "needs_review", summaryUnchanged: false });
    expect(report.warnings).toContainEqual({ code: "SUMMARY_CHANGED" });
  });

  it("상단 갱신시각, 종목별 이력, 일별 합계의 불일치를 독립적으로 검출한다", async () => {
    const book = fixture();
    book.DC_B[1][1] = date + " 11:00:00";
    book.DC_B[8][5] = date + " 11:01:00";
    book.Daily_Summary[1][6] = 95;
    const report = await readPortfolio("DC", mockRead(book));
    expect(report.warnings).toEqual(expect.arrayContaining([
      { code: "HOLDING_OUT_OF_SYNC", tabName: "DC_B" },
      { code: "HISTORY_OUT_OF_SYNC", tabName: "DC_B" },
      expect.objectContaining({ path: "Daily_Summary.latest.totalValue" }),
    ]));
    expect(report.integrity.status).toBe("needs_review");
  });
});

const email = "reader@example.invalid";
const scope = "https://www.googleapis.com/auth/spreadsheets.readonly";
const credentials = (key = "test-key") => JSON.stringify({ client_email: email, private_key: key });
const transporterOptions = { retry: false, retryConfig: { retry: 0 }, redirect: "error" };
const authOptions = { scopes: [scope], transporterOptions, useAuthRequestParameters: false };

function mockJWT() {
  return vi.fn(function () {
    return {
      transporter: { interceptors: { response: new Set() } },
      authorize: vi.fn(async () => ({ access_token: "synthetic", expiry_date: Date.now() + 3600000 })),
    };
  });
}

describe("설치된 SDK의 HTTP 전송 횟수", () => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });

  // 후속 응답은 성공하도록 두어 첫 실패가 재시도로 가려지는 경우도 감지한다.
  async function simulate(token: unknown, failAt = 0, status = 401, advanceMs = 0) {
    const attempts: string[] = [];
    const read = mockRead(fixture());
    const now = Date.UTC(2024, 2, 2);
    class SyntheticJWT extends RealJWT {
      constructor(options: ConstructorParameters<typeof RealJWT>[0]) {
        super(options);
        this.transporter.defaults.fetchImplementation = async (input, init) => {
          const url = new URL(String(input));
          if (init?.method === "POST" && url.href === "https://oauth2.googleapis.com/token") {
            attempts.push("OAuth");
            return Response.json(attempts.length === 1 ? token : { access_token: "second", expires_in: 3600 });
          }
          if (init?.method !== "GET" || url.hostname !== "sheets.googleapis.com" ||
              !url.pathname.endsWith("/values:batchGet") ||
              new Headers(init.headers).get("authorization") !== "Bearer synthetic") {
            attempts.push("예상 밖 전송");
            throw new Error();
          }
          const ranges = url.searchParams.getAll("ranges");
          attempts.push(ranges[0].split("!")[0]);
          if (attempts.length === 2) vi.setSystemTime(now + advanceMs);
          if (attempts.length === failAt + 1) return Response.json({ error: "synthetic" }, { status });
          return Response.json({ valueRanges: (await read(ranges)).map(values => ({ values })) });
        };
      }
    }
    vi.useFakeTimers({ toFake: ["Date"], now });
    try {
      const reader = createReader({ auth: { JWT: SyntheticJWT }, sheets: google.sheets.bind(google) },
        {}, () => credentials(privateKey));
      const out = vi.fn();
      const err = vi.fn();
      const code = await runCli(["--account", "DC"], async () => reader, out, err);
      const result = validateChildOutput({
        account: "DC", verifyOnly: true, code,
        stdout: Buffer.from(out.mock.calls[0]?.[0] ?? ""), stderr: Buffer.from(err.mock.calls[0]?.[0] ?? ""),
      });
      expect(result.output).not.toHaveProperty("data");
      return { attempts, code, status: result.output.status, diagnostic: result.output.diagnostic?.code };
    } finally {
      vi.useRealTimers();
    }
  }

  const valid = { access_token: "synthetic", expires_in: 3600 };
  it.each([
    ["토큰 누락", { expires_in: 3600 }], ["빈 토큰", { ...valid, access_token: "" }],
    ["공백 토큰", { ...valid, access_token: " " }], ["잘못된 자료형", { ...valid, access_token: 1 }],
    ["헤더 개행", { ...valid, access_token: "invalid\r\n" }],
    ["기간 누락", { access_token: valid.access_token }], ["기간 문자열", { ...valid, expires_in: "invalid" }],
    ["기간 불리언", { ...valid, expires_in: true }], ["무한 만료 시각", { ...valid, expires_in: 1e308 }],
    ["범위 밖 만료 시각", { ...valid, expires_in: 1e14 }], ["즉시 만료", { ...valid, expires_in: 0 }],
    ["이미 만료", { ...valid, expires_in: -1 }], ["시계 해상도 미만", { ...valid, expires_in: 1e-9 }],
    ["오류 객체", { error: "invalid_grant" }], ["토큰과 오류 공존", { ...valid, error: { code: 401 } }],
    ["빈 응답", null], ["비정상 인증 방식", { ...valid, token_type: "other" }],
  ] as const)("HTTP 200의 비정상 인증 결과를 거부한다 (%s)", async (_, token) => {
    for (const status of [401, 403]) {
      expect(await simulate(token, 1, status)).toEqual({
        attempts: ["OAuth"], code: 1, status: "READ_ERROR", diagnostic: "OAUTH",
      });
    }
  });

  const sequence = ["OAuth", "'Summary'", "'Daily_Summary'", "'DC_B'", "'Summary'"];
  it.each([0, 3300000, 3599999])("갱신 임계값 전후에도 최초 토큰만 쓴다 (%i ms)", async elapsed => {
    expect(await simulate(valid, 0, 401, elapsed)).toMatchObject({ attempts: sequence, code: 0, status: "SUCCESS" });
  });

  it("조회 중 만료되면 다음 batchGet 전에 중단한다", async () => {
    expect(await simulate(valid, 0, 401, 3600000)).toEqual({
      attempts: sequence.slice(0, 2), code: 1, status: "READ_ERROR", diagnostic: "OAUTH",
    });
  });

  it.each([[1, 401], [1, 403], [3, 401], [4, 403]])("제%i회 Sheets 실패 HTTP %i를 보존한다", async (at, status) => {
    expect(await simulate(valid, at, status, 3300000)).toEqual({
      attempts: sequence.slice(0, at + 1), code: 1, status: "READ_ERROR",
      diagnostic: status === 401 ? "OAUTH" : "SHEETS_PERMISSION",
    });
  });

  it.each([
    ["정상", 200, ["OAuth", "Sheets"]],
    ...["OAuth", "Sheets"].flatMap(target =>
      [429, 503, 401, 403, "ECONNREFUSED", "ETIMEDOUT"].map(error =>
        [target, error, target === "OAuth" ? ["OAuth"] : ["OAuth", "Sheets"]] as const)),
  ] as const)("%s %s에서 실패한 요청을 재전송하지 않는다", async (target, status, expected) => {
    const attempts: string[] = [];
    // Gaxios의 재시도 루프 안에서 호출되는 fetch만 이 JWT 인스턴스에 주입한다.
    class SyntheticJWT extends RealJWT {
      constructor(options: ConstructorParameters<typeof RealJWT>[0]) {
        super(options);
        this.transporter.defaults.fetchImplementation = async (input, init) => {
          const url = new URL(String(input));
          const request = init?.method === "POST" && url.href === "https://oauth2.googleapis.com/token"
            ? "OAuth" : init?.method === "GET" && url.hostname === "sheets.googleapis.com" &&
              url.pathname.endsWith("/values:batchGet") ? "Sheets" : "unknown";
          attempts.push(request);
          if (target === request) {
            if (typeof status === "string") throw Object.assign(new Error("합성 전송 실패"), { code: status });
            return Response.json({ error: "synthetic" }, { status });
          }
          return Response.json(request === "OAuth"
            ? { access_token: "synthetic", expires_in: 3600, token_type: "Bearer" }
            : { valueRanges: [{ values: [["합성 응답"]] }] });
        };
      }
    }
    const reader = createReader({ auth: { JWT: SyntheticJWT }, sheets: google.sheets.bind(google) },
      {}, () => credentials(privateKey));
    const response = reader(["'Summary'!A:L"]);
    if (status === 200) await expect(response).resolves.toEqual([[["합성 응답"]]]);
    else if (typeof status === "number") await expect(response).rejects.toMatchObject({ response: { status } });
    else await expect(response).rejects.toMatchObject({ code: status });
    expect(attempts).toEqual(expected);
  });
});

describe("읽기 전용 CLI", () => {
  it.each(["ISA", "DC"])("%s 조회에 JWT의 단일 scope와 값 조회 요청만 허용한다", async account => {
    const read = mockRead(fixture());
    const JWT = mockJWT();
    const batchGet = vi.fn(async ({ ranges }) => ({
      data: { valueRanges: (await read(ranges)).map(values => ({ values })) },
    }));
    const write = vi.fn();
    const sheets = vi.fn(() => ({ spreadsheets: {
      values: { batchGet, update: write, clear: write, append: write, batchUpdate: write,
        batchClear: write, batchUpdateByDataFilter: write, batchClearByDataFilter: write },
      batchUpdate: write, create: write, sheets: { copyTo: write },
    } }));
    const readFile = vi.fn(() => credentials());
    const reader = createReader({ auth: { JWT }, sheets }, {}, readFile);
    const out = vi.fn();
    const err = vi.fn();
    expect(await runCli(["--account", account], async () => reader, out, err)).toBe(0);
    expect(JSON.parse(out.mock.calls[0][0]).account).toBe(account);
    expect(err).not.toHaveBeenCalled();
    expect(readFile).toHaveBeenCalledWith(fileURLToPath(new URL("../../google-service-account.json", import.meta.url)));
    expect(JWT).toHaveBeenCalledWith({ email, key: "test-key", ...authOptions });
    expect(batchGet).toHaveBeenCalledTimes(4);
    const target = batchGet.mock.calls[0][0].spreadsheetId;
    expect(() => verifyTarget({}, () => JSON.stringify({ spreadsheetId: target }))).not.toThrow();
    const readConfig = vi.fn(() => '{"spreadsheetId":"other"}');
    expect(() => verifyTarget({ GOOGLE_ASSET_SPREADSHEET_ID: target }, readConfig)).not.toThrow();
    expect(readConfig).not.toHaveBeenCalled();
    for (const [request] of batchGet.mock.calls) {
      expect(request).toMatchObject({
        spreadsheetId: target, valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "SERIAL_NUMBER",
      });
    }
    expect(write).not.toHaveBeenCalled();
    createReader({ auth: { JWT }, sheets }, { GOOGLE_APPLICATION_CREDENTIALS: "/mock/key.json" }, readFile);
    expect(readFile).toHaveBeenLastCalledWith("/mock/key.json");
    expect(JWT).toHaveBeenLastCalledWith({ email, key: "test-key", ...authOptions });
  });

  it("상대 경로의 앞뒤 공백을 제거하고 실제 개행과 이스케이프된 개행을 정규화한다", () => {
    const JWT = vi.fn();
    const readFile = vi.fn(() => credentials("A\\nB\\r\\nC\r\nD\n"));
    createReader({ auth: { JWT }, sheets: () => ({ spreadsheets: {} }) },
      { GOOGLE_APPLICATION_CREDENTIALS: "  mock/key.json  " }, readFile);
    expect(readFile).toHaveBeenCalledWith(resolve("mock/key.json"));
    expect(JWT).toHaveBeenCalledWith({ email, key: "A\nB\nC\nD\n", ...authOptions });
  });

  it("실제 JWT가 서명한 OAuth 요청에 서비스 계정 iss와 단일 읽기 scope가 포함된다", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    const batchGet = vi.fn();
    const response = { spreadsheets: { values: { batchGet } } };
    const sheets = vi.fn<(options: { auth: RealJWT["transporter"] }) => typeof response>(() => response);
    const reader = createReader({ auth: { JWT: RealJWT }, sheets }, { GOOGLE_APPLICATION_CREDENTIALS: "/mock/key.json" },
      () => credentials(privateKey.replaceAll("\n", "\\n")));
    const { auth } = sheets.mock.calls[0][0];
    // 실제 서명까지 실행한 뒤 이 인스턴스의 HTTP 전송만 차단한다.
    const request = vi.spyOn(auth, "request").mockRejectedValue({
      response: { status: 400, data: { error: "invalid_grant", error_description: "비공개" } },
    });
    try {
      const out = vi.fn();
      const err = vi.fn();
      expect(await runCli(["--account", "ISA"], async () => reader, out, err)).toBe(1);
      expect(request).toHaveBeenCalledTimes(1);
      expect(batchGet).not.toHaveBeenCalled();
      const body = request.mock.calls[0][0]?.data as URLSearchParams;
      const [header, payload, signature] = body.get("assertion")!.split(".");
      expect(verify("RSA-SHA256", Buffer.from(header + "." + payload), publicKey,
        Buffer.from(signature, "base64url"))).toBe(true);
      expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toMatchObject({ iss: email, scope });
      expect(out).not.toHaveBeenCalled();
      expect(err).toHaveBeenCalledWith("[OAUTH HTTP 400] 서비스 계정과 서명 키 등 OAuth 인증 설정을 확인하세요.");
    } finally {
      request.mockRestore();
    }
  });

  it("타 문서 ID는 설정과 환경변수 모두 거부한다", () => {
    expect(() => verifyTarget({}, () => '{"spreadsheetId":"other"}')).toThrow();
    expect(() => verifyTarget({ GOOGLE_ASSET_SPREADSHEET_ID: "other" })).toThrow();
  });

  it.each([
    { valueRanges: [] },
    { spreadsheetId: "other", valueRanges: [{ values: [["비공개"]] }] },
    null,
    { valueRanges: [null] },
    { valueRanges: [{ values: "비공개" }] },
    { valueRanges: [{ values: ["비공개"] }] },
  ])("예상과 다른 일괄 응답은 출력하지 않고 중단한다", async data => {
    const batchGet = vi.fn(async () => ({ data }));
    const reader = createReader({
      auth: { JWT: mockJWT() },
      sheets: () => ({ spreadsheets: { values: { batchGet } } }),
    }, {}, () => credentials());
    const out = vi.fn();
    const err = vi.fn();
    expect(await runCli(["--account", "ISA"], async () => reader, out, err)).toBe(1);
    expect(out).not.toHaveBeenCalled();
    expect(batchGet).toHaveBeenCalledTimes(1);
    expect(err).toHaveBeenCalledWith(expect.stringMatching(/^\[RESPONSE_FORMAT\] /));
    expect(JSON.stringify(err.mock.calls)).not.toMatch(/비공개|other|valueRanges/);
  });

  it("도움말과 잘못된 인자는 인증이나 조회 없이 끝난다", async () => {
    const open = vi.fn();
    const out = vi.fn();
    const err = vi.fn();
    for (const args of [[], ["--account"], ["--account", "ALL"], ["--account", "DC", "--extra"]]) {
      expect(await runCli(args, open, out, err)).toBe(1);
    }
    expect(out).not.toHaveBeenCalled();
    expect(await runCli(["--help"], open, out, err)).toBe(0);
    expect(JSON.parse(out.mock.calls[0][0]).usage).toHaveLength(3);
    expect(open).not.toHaveBeenCalled();
  });

  it("오류에 요청 헤더·응답·원본 예외를 출력하지 않는다", async () => {
    const out = vi.fn();
    const err = vi.fn();
    const fail = async () => {
      throw Object.assign(new Error("비공개"), { headers: { Authorization: "헤더" }, response: { data: "본문" } });
    };
    for (const open of [fail, async () => fail]) {
      expect(await runCli(["--account", "DC"], open, out, err)).toBe(1);
    }
    expect(out).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(err.mock.calls)).not.toMatch(/비공개|헤더|본문|Authorization/);
  });

  it("필수 헤더가 없으면 조회를 중단하고 정합성 경고 시 JSON과 상태 코드 2를 반환한다", async () => {
    const book = fixture();
    const out = vi.fn();
    const err = vi.fn();
    const args = ["--account", "DC"];
    book.DC_B[7] = [];
    expect(await runCli(args, async () => mockRead(book), out, err)).toBe(2);
    expect(JSON.parse(out.mock.calls[0][0]).holdings[0].detail).toBeNull();
    book.Summary[6] = [];
    const read = mockRead(book);
    expect(await runCli(args, async () => read, out, err)).toBe(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(out).toHaveBeenCalledTimes(1);
    expect(err).toHaveBeenLastCalledWith(expect.stringMatching(/^\[RESPONSE_FORMAT\] /));
  });
});

describe("인증 파일 오류", () => {
  async function checkFailure(read: () => string, type: string) {
    const JWT = vi.fn();
    const sheets = vi.fn();
    const open = async () => createReader({ auth: { JWT }, sheets }, {}, read);
    const out = vi.fn();
    const err = vi.fn();
    expect(await runCli(["--account", "DC"], open, out, err)).toBe(1);
    expect(JWT).not.toHaveBeenCalled();
    expect(sheets).not.toHaveBeenCalled();
    expect(out).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalledTimes(1);
    expect(err).toHaveBeenCalledWith(expect.stringMatching(new RegExp("^\\[" + type + "\\] ")));
    expect(JSON.stringify(err.mock.calls)).not.toMatch(/비공개|example\.invalid|test-key|stack|\.json/);
  }

  it.each(["ENOENT", "EACCES"])("파일 접근 실패 %s", async code => {
    await checkFailure(() => {
      throw Object.assign(new Error("비공개.json"), { code });
    }, "CREDENTIAL_FILE");
  });

  it("JSON 파싱 예외에 포함된 원문을 노출하지 않는다", async () => {
    await checkFailure(() => '{"private_key":"비공개"', "CREDENTIAL_JSON");
  });

  it.each([
    ["객체 없음", null],
    ["client_email 누락", { private_key: "test-key" }],
    ["client_email 타입", { client_email: 123, private_key: "test-key" }],
    ["client_email 빈 문자열", { client_email: "  ", private_key: "test-key" }],
    ["private_key 누락", { client_email: email }],
    ["private_key 타입", { client_email: email, private_key: ["비공개"] }],
    ["private_key 빈 문자열", { client_email: email, private_key: "" }],
    ["private_key 개행만 존재", { client_email: email, private_key: " \\n\r\n" }],
  ])("%s", async (_, data) => {
    await checkFailure(() => JSON.stringify(data), "CREDENTIAL_FIELDS");
  });
});

describe("안전한 API 오류 진단", () => {
  const http = (status: number, error: unknown = { message: "비공개" }) => ({
    response: { status, data: { error, content: "금융데이터" } },
  });

  it.each([
    ["OAUTH HTTP 400", http(400, "invalid_grant")],
    ["OAUTH HTTP 401", http(401)],
    ["SHEETS_PERMISSION HTTP 403", http(403)],
    ["DOCUMENT_RANGE HTTP 400", http(400)],
    ["DOCUMENT_RANGE HTTP 404", http(404)],
    ["RATE_LIMIT HTTP 403", http(403, { errors: [{ reason: "userRateLimitExceeded" }] })],
    ["RATE_LIMIT HTTP 429", http(429)],
    ["GOOGLE_SERVER HTTP 500", http(500)],
    ["GOOGLE_SERVER HTTP 503", http(503)],
    ["NETWORK HTTP 408", http(408)],
    ["NETWORK", { code: "ENOTFOUND" }],
    ["NETWORK", { cause: { code: "ECONNRESET" } }],
    ["NETWORK", { code: "ETIMEDOUT" }],
    ["NETWORK", { name: "TimeoutError" }],
    ["UNKNOWN", { status: "403\n비공개", code: "비공개" }],
    ["UNKNOWN", { status: 12345678 }],
    ["UNKNOWN HTTP 418", http(418)],
  ] as const)("%s 이외의 예외 정보는 출력하지 않는다 (%#)", async (label, fields) => {
    const fail = async () => {
      throw Object.assign(new Error("비공개"), {
        stack: "스택", config: { url: "https://example.invalid/문서", headers: { Authorization: "토큰" } },
        private_key: "인증정보", client_email: email,
      }, fields);
    };
    const out = vi.fn();
    const err = vi.fn();
    expect(await runCli(["--account", "ISA"], async () => fail, out, err)).toBe(1);
    expect(out).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalledTimes(1);
    expect(err).toHaveBeenCalledWith(expect.stringContaining("[" + label + "] "));
    const [code, status] = label.split(" HTTP ");
    expect(validateChildOutput({
      account: "ISA", code: 1, stdout: Buffer.alloc(0), stderr: Buffer.from(err.mock.calls[0][0]),
    })).toMatchObject({
      exitCode: 1, output: { status: "READ_ERROR", account: "ISA", childExitCode: 1,
        diagnostic: { code, httpStatus: status ? Number(status) : null } },
    });
    expect(JSON.stringify(err.mock.calls)).not.toMatch(
      /비공개|스택|https:|example\.invalid|Authorization|토큰|인증정보|금융데이터|12345678|invalid_grant/,
    );
  });
});
