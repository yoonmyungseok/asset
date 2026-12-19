import { describe, expect, it } from "vitest";
import { validateChildOutput, validationError } from "../../scripts/account-sheet-contract.mjs";
import { MESSAGES, REVIEW_MESSAGE } from "../../scripts/read-google-sheet.mjs";
import { fixtureReport } from "../fixtures/account-sheet-child.mjs";

function failure(childExitCode = 0, validationCode: string = expect.stringMatching(/^[A-Z_]+$/), account = "ISA") {
  return { exitCode: 3, output: { status: "VALIDATION_ERROR", account, childExitCode, validationCode } };
}
const verification = {
  contractPassed: true, integrityStatus: "checks_passed", atomicityGuaranteed: false,
  warningCount: 0, missingCount: 0, elapsedMs: expect.any(Number),
};
const network = `[NETWORK] ${MESSAGES.NETWORK}`;
const bytes = (value: string | Buffer) => typeof value === "string" ? Buffer.from(value) : value;
function validate(stdout: string | Buffer, code = 0, stderr: string | Buffer = "", account = "ISA", verifyOnly = false) {
  return validateChildOutput({ account, code, stdout: bytes(stdout), stderr: bytes(stderr), verifyOnly });
}
function review(report: unknown) {
  return validate(JSON.stringify(report), 2, REVIEW_MESSAGE);
}

describe("생성기와 공통 출력 계약", () => {
  it.each(["ISA", "DC"])("%s 분석용 값만 재구성한다", account => {
    const report = fixtureReport(account);
    const json = JSON.stringify(report);
    const result = validate(json + "\r\n", 0, "", account);
    expect(result).toMatchObject({ exitCode: 0, output: { status: "SUCCESS", account, childExitCode: 0, verification, data: {
      totals: report.totals, accounts: report.accounts, period: report.period, semantics: report.semantics,
      integrity: report.integrity, dailyHistory: report.dailyHistory, latestDaily: report.latestDaily,
      holdings: [{ name: "합성종목", symbol: "SYN", detail: report.holdings[0].detail,
        accountTypeWeightPct: report.holdings[0].accountTypeWeightPct, portfolioWeightPct: 40 }],
    } } });
    expect(JSON.stringify(result)).not.toContain("tabName");
    expect(validate(json, 0, "", account, true)).toEqual({ exitCode: 0, output: { status: "SUCCESS", account, childExitCode: 0, verification } });
    expect(validate(json, 0, "", account === "DC" ? "ISA" : "DC")).toEqual(failure(0, "ACCOUNT_MISMATCH", account === "DC" ? "ISA" : "DC"));
  });

  it.each(["cash", "zero", "multiple", "zeroHolding", "zeroMultiple"])("%s 정상 경계 조건을 보존한다", scenario => {
    const report = fixtureReport("DC", scenario);
    expect(validate(JSON.stringify(report), 0, "", "DC")).toMatchObject({
      exitCode: 0, output: { data: { accounts: report.accounts, totals: report.totals, latestDaily: report.latestDaily } },
    });
  });

  it.each([
    ["noAccount", ["ACCOUNT_NOT_FOUND", "VALUE_MISMATCH"], 8, []],
    ["old", ["HISTORY_OUT_OF_SYNC"], 1, []], ["noDaily", ["HISTORY_OUT_OF_SYNC"], 1, []],
    ["missing", ["VALUE_MISMATCH"], 3, ["missing"]], ["missingOnly", [], 0, ["empty"]],
    ["invalidCell", ["INVALID_CELL"], 1, []], ["noTab", ["INVALID_TAB"], 1, ["missing"]],
    ["collision", ["HOLDING_COUNT_MISMATCH", "TAB_COLLISION", "VALUE_MISMATCH"], 5, []],
    ["invalidHeader", ["INVALID_HOLDING_HEADER"], 1, []], ["noDetailTime", ["HOLDING_OUT_OF_SYNC"], 1, ["empty"]],
    ["noPrice", ["VALUE_MISMATCH"], 1, ["missing"]], ["noHistory", ["HISTORY_OUT_OF_SYNC"], 1, []],
    ["invalidDates", ["INVALID_DATES"], 1, []], ["conflict", ["HISTORY_CONFLICT", "HISTORY_OUT_OF_SYNC"], 2, []],
    ["mismatch", ["VALUE_MISMATCH"], 4, []], ["changed", ["SUMMARY_CHANGED"], 1, []],
    ["cleared", ["SUMMARY_CHANGED"], 1, []], ["future", ["FUTURE_SYNC"], 1, []],
    ["badDaily", ["INVALID_DAILY_HEADER"], 1, []], ["missingDay", ["INVALID_DATES"], 1, ["missing"]],
    ["missingTime", ["INVALID_HISTORY_TIME"], 1, ["empty"]],
    ["unconfirmed", ["UNCONFIRMED_QUANTITY", "VALUE_MISMATCH"], 4, []],
    ["unconfirmedMissing", ["UNCONFIRMED_QUANTITY", "VALUE_MISMATCH"], 4, ["missing"]],
    ["archived", ["ARCHIVED_DAILY_OUT_OF_SYNC"], 1, []],
  ] as const)("%s의 경고·누락 분류만 반환한다", (scenario, warningCodes, warningCount, missingReasons) => {
    const report = fixtureReport("ISA", scenario);
    const expected = { exitCode: 2, output: {
      status: "NEEDS_REVIEW", account: "ISA", childExitCode: 2, warningCodes, missingReasons,
      verification: { ...verification, integrityStatus: "needs_review", warningCount,
        missingCount: scenario === "unconfirmedMissing" ? 2 : missingReasons.length },
    } };
    expect(review(report)).toEqual(expected);
    expect(validate(JSON.stringify(report), 2, REVIEW_MESSAGE + "\n", "ISA", true)).toEqual(expected);
    expect(JSON.stringify(expected)).not.toMatch(/합성|SYN\b|Summary|\[\d+\]|2024-/);
  });

  const json = JSON.stringify(fixtureReport());
  it.each([
    "", "[]", "null", "12", '"문자열"', "{}", json.slice(0, -1), json + json, json + "\n\n",
    " " + json, json + "\r", "\ufeff" + json, json.replace('"quantity":1', '"quantity":1e999'),
  ].map((value, index) => ({ value, index })))("손상·비정상 JSON $index", ({ value }) => {
    expect(validate(value)).toEqual(failure());
  });

  it("중복 필드와 따옴표 안의 콜론을 구별한다", () => {
    const report = fixtureReport();
    report.accounts[0].name = '합성 "계좌": 1';
    const text = JSON.stringify(report, null, 2);
    expect(validate(text).exitCode).toBe(0);
    expect(validate(text.replace('"account":', '"account":"DC","account":'))).toEqual(failure(0, "DUPLICATE_JSON_KEY"));
    expect(validate(text.replace('"quantity":', '"quanti\\u0074y":9,"quantity":'))).toEqual(failure(0, "DUPLICATE_JSON_KEY"));
  });

  type Mutation = [string, (report: ReturnType<typeof fixtureReport>) => void];
  const cases: Mutation[] = [
    ["필수 키", r => { delete r.latestDaily; }],
    ["추가 필드", r => { r.extra = "SECRET"; }],
    ["상세 추가 필드", r => { r.holdings[0].detail.extra = "SECRET"; }],
    ["중첩 필수 필드", r => { delete r.holdings[0].detail.history[0].profitRate; }],
    ["통화", r => { r.semantics.currency = "USD"; }],
    ["계좌 배열", r => { r.accounts = {}; }],
    ["합계", r => { r.totals.totalValue += 1; }],
    ["예수금 자료형", r => { r.accounts[0].cashBalance = "20"; }],
    ["보유 수량", r => { r.holdings[0].quantity = 0; }],
    ["상세 상태", r => { r.holdings[0].detail.status = "매도"; }],
    ["상세와 요약", r => { r.holdings[0].detail.quantity += 1; }],
    ["중복 탭", r => { r.holdings.push(r.holdings[0]); }],
    ["종목 비중", r => { r.holdings[0].accountTypeWeightPct = null; }],
    ["현금 비중", r => { r.totals.cashWeightPct = null; }],
    ["최신 일별 null", r => { r.latestDaily = null; }],
    ["최신 일별 대조", r => { r.latestDaily.totalValue += 1; }],
    ["상세 null", r => { r.holdings[0].detail = null; }],
    ["상세 시각 null", r => { r.holdings[0].detail.updatedAt = null; }],
    ["원본 비중 null", r => { r.holdings[0].portfolioWeightPct = null; }],
    ["원본 비중 자릿수", r => { r.holdings[0].portfolioWeightPct = 40.001; }],
    ["요약과 상세 평단가 동시 변조", r => {
      r.holdings[0].avgCostPrice = r.holdings[0].detail.avgCostPrice = 100.1;
    }],
    ["일별 예수금 자릿수", r => { r.dailyHistory[0].cashBalance = 20.1; }],
    ["과거 수익률 자릿수", r => { r.dailyHistory[0].profitRate = 0.001; }],
    ["과거 종목 가격 자릿수", r => { r.holdings[0].detail.history[0].currentPrice = 100.5; }],
    ["허용 범위 밖 일별 숫자", r => { r.dailyHistory[0].cashBalance = 1e100; }],
    ["일별 숫자 null", r => { r.dailyHistory[0].cashBalance = null; }],
    ["종목 숫자 null", r => { r.holdings[0].detail.history[0].profitLoss = null; }],
    ["일별 날짜 중복", r => { r.dailyHistory.unshift(r.dailyHistory[0]); }],
    ["상세 날짜 중복", r => { r.holdings[0].detail.history[0].date = r.asOfDate; }],
    ["상세 내림차순", r => { r.holdings[0].detail.history.reverse(); }],
    ["일별 내림차순", r => { r.dailyHistory.reverse(); r.latestDaily = r.dailyHistory[1]; }],
    ["일별 구간 밖", r => { r.dailyHistory[0].date = "2023-12-30"; }],
    ["상세 구간 밖", r => { r.holdings[0].detail.history[0].date = "2023-12-30"; }],
    ["잘못된 윤일", r => { r.holdings[0].detail.history[0].date = "2024-02-30"; }],
    ["갱신일 역전", r => { r.dailyHistory[0].updatedAt = "2023-12-29T01:00:00+09:00"; }],
    ["동기화 후 갱신", r => { r.dailyHistory[0].updatedAt = "2024-03-01T13:00:00+09:00"; }],
    ["명시적 오프셋 누락", r => { r.syncedAt = r.syncedAt.slice(0, -6); }],
    ["잘못된 시차", r => { r.queriedAt = "2024-03-01T03:01:00.000Z"; }],
    ["없는 시각", r => { r.queriedAt = "2024-03-01T24:00:00.000+09:00"; }],
    ["미래 동기화", r => { r.queriedAt = "2024-02-01T00:00:00.000+09:00"; }],
    ["변경 후 시각", r => { r.integrity.syncedAtAfter = null; }],
    ["변경 여부", r => { r.integrity.summaryUnchanged = false; }],
    ["원자성", r => { r.integrity.atomicityGuaranteed = true; }],
    ["기간 시작일", r => { r.period.from = "2023-12-30"; }],
    ["기간 일수", r => { r.period.days = 61; }],
    ["기준일", r => { r.asOfDate = "2024-02-29"; }],
    ["경고 존재", r => { r.warnings.push({ code: "HOLDING_COUNT_MISMATCH" }); }],
  ];
  it.each(cases)("%s 위반을 두 출력 모드에서 거부한다", (_, change) => {
    const report = fixtureReport();
    change(report);
    const input = JSON.stringify(report);
    expect(validate(input)).toEqual(failure());
    expect(validate(input, 0, "", "ISA", true)).toEqual(failure());
  });

  it("종료 코드와 상태, 경고 유무가 일치해야 한다", () => {
    const report = fixtureReport();
    expect(review(report)).toEqual(failure(2));
    report.integrity.status = "needs_review";
    expect(review(report)).toEqual(failure(2));
    expect(validate(JSON.stringify(report))).toEqual(failure());
    expect(validate(JSON.stringify(fixtureReport("ISA", "old")))).toEqual(failure());
  });

  const reviewCases: Mutation[] = [
    ["오류 경로 추가 필드", r => { r.missing[0].raw = "SECRET"; }],
    ["정의되지 않은 누락", r => { r.missing[0].reason = "SECRET"; }],
    ["정의되지 않은 경고", r => { r.warnings.push({ code: "SECRET" }); }],
    ["존재하지 않는 탭", r => { r.missing.push({ path: "unknown[3].date", reason: "empty" }); }],
    ["빈 경로", r => { r.missing[0].path = ""; }],
    ["무관한 null", r => { r.holdings[0].name = null; }],
    ["일별 null", r => { r.dailyHistory[0].profitLoss = null; }],
    ["상세 이력 null", r => { r.holdings[0].detail.history[0].marketValue = null; }],
    ["동기화 경고 누락", r => { r.integrity.summaryUnchanged = false; r.integrity.syncedAtAfter = null; }],
    ["상세 누락 근거 없음", r => { r.holdings[0].detail = null; }],
    ["경고 허용 오차", r => { r.warnings[0].tolerance = -1; }],
  ];
  it.each(reviewCases)("코드 2에서도 %s 거부", (_, change) => {
    const report = fixtureReport("ISA", "missing");
    change(report);
    expect(review(report)).toEqual(failure(2));
  });

  it("기간 밖의 최신 일별 기록은 최근 이력이 비었을 때만 허용한다", () => {
    const report = fixtureReport("ISA", "old");
    report.latestDaily.date = report.period.from;
    expect(review(report)).toEqual(failure(2));
    report.latestDaily.date = "2023-12-30";
    report.dailyHistory = fixtureReport().dailyHistory;
    expect(review(report)).toEqual(failure(2));
  });

  it.each(["test@example.invalid", "Bearer SECRET", "-----BEGIN PRIVATE KEY-----", "access_token=SECRET",
    "process.env.EXAMPLE", "DOC_ID_fake", "Error: synthetic", "Authorization: SECRET", "x".repeat(180), "a\nb", "a\u0000b", "a\u202eb", "fake_document_id_" + "x".repeat(32)])(
    "자유 문자열의 합성 민감정보와 제어 문자를 차단한다 (%#)", value => {
      const report = fixtureReport();
      report.accounts[0].institution = value;
      expect(validate(JSON.stringify(report))).toEqual(failure(0,
        value.length > 160 ? "STRING_LIMIT_EXCEEDED" : "SENSITIVE_OUTPUT"));
    });
});

describe("바이트와 진단 계약", () => {
  it.each(Object.entries(MESSAGES))("%s의 고정 메시지만 허용한다", (code, message) => {
    if (["GOOGLE_SERVER", "DOCUMENT_RANGE", "SHEETS_PERMISSION"].includes(code)) {
      expect(validate("", 1, `[${code}] ${message}\n`)).toEqual(failure(1, "UNEXPECTED_STDERR"));
      return;
    }
    expect(validate("", 1, `[${code}] ${message}\n`)).toMatchObject({
      exitCode: 1, output: { status: "READ_ERROR", diagnostic: { code, message, httpStatus: null } },
    });
  });
  it.each([[null, "NO_HTTP"], [408, "HTTP_408"], [400, "OTHER_HTTP"], [499, "OTHER_HTTP"]] as const)(
    "NETWORK HTTP %s를 분리한다", (httpStatus, kind) => {
      const line = `[NETWORK${httpStatus ? " HTTP " + httpStatus : ""}] ${MESSAGES.NETWORK}\r\n`;
      expect(validate("", 1, line)).toEqual({ exitCode: 1, output: {
        status: "READ_ERROR", account: "ISA", childExitCode: 1, diagnostic: { code: "NETWORK", httpStatus, message: MESSAGES.NETWORK, network: kind },
      } });
    });
  it.each(["", network + "\n\n", " " + network, network + " ", network + "\nSECRET", "[UNKNOWN] SECRET",
    "[constructor] SECRET", network.replace("NETWORK", "UNEXPECTED"), ...["399", "600", "0408", "408.0"].map(
      value => network.replace("NETWORK", "NETWORK HTTP " + value))])("비정상 진단 거부 (%#)", line => {
    expect(validate("", 1, line)).toEqual(failure(1, "UNEXPECTED_STDERR"));
  });
  it("코드별 빈 스트림과 코드 2의 고정 문구를 엄격히 구분한다", () => {
    const report = JSON.stringify(fixtureReport("ISA", "missing"));
    expect(validate(report, 2, "")).toEqual(failure(2, "UNEXPECTED_STDERR"));
    expect(validate(report, 2, REVIEW_MESSAGE + "\n\n")).toEqual(failure(2, "UNEXPECTED_STDERR"));
    expect(validate(report, 2, REVIEW_MESSAGE + " SECRET")).toEqual(failure(2, "UNEXPECTED_STDERR"));
    expect(validate("\n", 1, network)).toEqual(failure(1, "EXIT_STATUS_MISMATCH"));
    expect(validate(JSON.stringify(fixtureReport()), 0, "\n")).toEqual(failure(0, "UNEXPECTED_STDERR"));
    expect(validate(JSON.stringify(fixtureReport()), 77)).toEqual(failure(77, "EXIT_STATUS_MISMATCH"));
  });
  it("양쪽 스트림에서 잘못된 UTF-8을 대체 문자로 복구하지 않는다", () => {
    const json = JSON.stringify(fixtureReport());
    const [left, right] = json.split("합성계좌");
    const bad = Buffer.from([0xc3, 0x28]);
    expect(validate(Buffer.concat([Buffer.from(left), bad, Buffer.from(right)]))).toEqual(failure(0, "INVALID_UTF8"));
    expect(validate("", 1, Buffer.concat([Buffer.from(network), bad]))).toEqual(failure(1, "INVALID_UTF8"));
  });
});

describe("고정 기대값으로 금융 계산과 정합성 검증", () => {
  it.each([
    ["multiple", 160, 140, 20, 14.28571429, 40, 25, 75, 40],
    ["zeroHolding", 0, 100, -100, -100, 0, null, null, 0],
    ["zero", 0, 0, 0, 0, 0, null, undefined, undefined],
    ["zeroMultiple", 0, 0, 0, null, 0, null, undefined, undefined],
    ["cash", 20, 20, 0, 0, 20, 100, undefined, undefined],
  ] as const)("%s의 분모, 예수금과 원본 비중을 구분한다", (mode, totalValue, investedCost, profitLoss,
    profitRate, cashBalance, cashWeightPct, accountWeight, portfolioWeight) => {
    const result = validate(JSON.stringify(fixtureReport("ISA", mode)));
    expect(result.exitCode).toBe(0);
    expect(result.output.data.totals).toEqual({ totalValue, investedCost, profitLoss, profitRate, cashBalance, cashWeightPct });
    expect(result.output.data.holdings[0]?.accountTypeWeightPct).toBe(accountWeight);
    expect(result.output.data.holdings[0]?.portfolioWeightPct).toBe(portfolioWeight);
    expect(result.output.data).not.toHaveProperty("sourceRows");
  });

  it.each([
    ["pastLoss", ["VALUE_MISMATCH"]], ["pastRate", ["RATE_MISMATCH"]], ["touching", ["RATE_MISMATCH"]],
    ["pastBoth", ["VALUE_MISMATCH", "RATE_MISMATCH"]], ["outsideRounding", ["VALUE_MISMATCH", "RATE_MISMATCH"]],
  ] as const)("%s 과거 오류를 생성하고 진단 누락 시 검증기가 독립적으로 거부한다", (scenario, codes) => {
    const report = fixtureReport("ISA", scenario);
    expect(report.latestDaily).toMatchObject({ totalValue: 140, investedCost: 120, profitLoss: 20, profitRate: 16.67 });
    expect(report.warnings).toEqual(codes.map(code => code === "VALUE_MISMATCH"
      ? { code, path: "dailyHistory[0].profitLoss", tolerance: 1 }
      : { code, path: "dailyHistory[0].profitRate" }));
    expect(review(report)).toEqual({ exitCode: 2, output: {
      status: "NEEDS_REVIEW", account: "ISA", childExitCode: 2, warningCodes: codes, missingReasons: [],
      verification: { ...verification, integrityStatus: "needs_review", warningCount: codes.length },
    } });
    report.warnings = [];
    report.integrity.status = "checks_passed";
    for (const only of [false, true]) {
      expect(validate(JSON.stringify(report), 0, "", "ISA", only)).toEqual(failure(0, "INTEGRITY_MISMATCH"));
    }
  });

  it.each(["zeroBase", "rounding"])("%s 표시 원금 0과 실제로 가능한 반올림 경계를 보존한다", scenario => {
    const report = fixtureReport("ISA", scenario);
    expect(report.warnings).toEqual([]);
    expect(validate(JSON.stringify(report)).exitCode).toBe(0);
  });

  it("최근 행과 기간 밖 갱신 경고를 섞거나 가려도 검증한다", () => {
    const report = fixtureReport("ISA", "archived");
    expect(report.dailyHistory).toHaveLength(2);
    expect(JSON.stringify(report)).not.toContain("2023-12-30");
    expect(report.warnings).toEqual([{ code: "ARCHIVED_DAILY_OUT_OF_SYNC" }]);
    report.warnings = [{ code: "HISTORY_OUT_OF_SYNC", tabName: "Daily_Summary" }];
    expect(review(report)).toEqual(failure(2, "INTEGRITY_MISMATCH"));
    report.warnings = [{ code: "ARCHIVED_DAILY_OUT_OF_SYNC" }];
    report.dailyHistory[0].updatedAt = "2024-03-01T13:00:00+09:00";
    expect(review(report)).toEqual(failure(2, "INTEGRITY_MISMATCH"));
    report.warnings.push({ code: "HISTORY_OUT_OF_SYNC", tabName: "Daily_Summary" });
    expect(review(report).output.verification.warningCount).toBe(2);
  });
});

describe("진단 조합과 오류 원인", () => {
  it.each([0, 2, 3])("일별 헤더 오류와 기간 밖 경고는 공존할 수 없다 (행 %i개)", count => {
    const report = fixtureReport("ISA", "badDaily");
    report.sourceRows.dailyCount = count;
    expect(report.dailyHistory).toEqual([]);
    expect(report.latestDaily).toBeNull();
    expect(report.warnings).toEqual([{ code: "INVALID_DAILY_HEADER" }]);
    expect(review(report).exitCode).toBe(2);
    report.warnings.push({ code: "ARCHIVED_DAILY_OUT_OF_SYNC" });
    expect(review(report)).toEqual(failure(2, "INTEGRITY_MISMATCH"));
  });

  it("기간 밖 갱신 경고에는 최근 기록과 별도의 원본 행이 필요하다", () => {
    const report = fixtureReport("ISA", "archived");
    expect(review(report).output.warningCodes).toEqual(["ARCHIVED_DAILY_OUT_OF_SYNC"]);
    report.sourceRows.dailyCount = 0;
    expect(review(report)).toEqual(failure(2, "INTEGRITY_MISMATCH"));
    const empty = fixtureReport("ISA", "noDaily");
    empty.sourceRows.dailyCount = 1;
    empty.warnings.push({ code: "ARCHIVED_DAILY_OUT_OF_SYNC" });
    expect(review(empty)).toEqual(failure(2, "INTEGRITY_MISMATCH"));
  });

  it.each([
    ["collision", ["ISA_SYN"], 2],
    ["caseCollision", ["ISA_SYN", "isa_syn"], 2],
    ["tripleCollision", ["ISA_SYN", "isa_syn", "ISA_Syn"], 3],
  ] as const)("%s 그룹은 모든 상세를 보류하고 원래 표기별로 한 번씩 진단한다", (mode, tabs, count) => {
    const report = fixtureReport("ISA", mode);
    expect(report.holdings.map((h: { detail: unknown }) => h.detail)).toEqual(Array(count).fill(null));
    expect(report.warnings.filter((w: { code: string }) => w.code === "TAB_COLLISION"))
      .toEqual(tabs.map(tabName => ({ code: "TAB_COLLISION", tabName })));
    expect(review(report).exitCode).toBe(2);
    const partial = structuredClone(report);
    partial.warnings = partial.warnings.filter((w: { tabName: string }) => w.tabName !== "ISA_SYN");
    expect(review(partial)).toEqual(failure(2, "INTEGRITY_MISMATCH"));
    // 동시에 상세와 행 수를 복원해 단순 null-진단 대응만으로는 잡히지 않는 조합을 만든다.
    partial.holdings[0].detail = fixtureReport().holdings[0].detail;
    partial.sourceRows.detailCounts[0] = 2;
    expect(review(partial)).toEqual(failure(2, "INTEGRITY_MISMATCH"));
    const wrong = report.warnings.find((w: { code: string }) => w.code === "TAB_COLLISION");
    wrong.code = "INVALID_HOLDING_HEADER";
    expect(review(report)).toEqual(failure(2, "INTEGRITY_MISMATCH"));
  });

  it("충돌 그룹 밖의 상세는 그대로 유지한다", () => {
    const report = fixtureReport("ISA", "tripleCollision");
    report.holdings[2].tabName = "ISA_OTHER";
    report.holdings[2].detail = fixtureReport().holdings[0].detail;
    report.sourceRows.detailCounts[2] = 2;
    report.warnings = report.warnings.filter((w: { tabName: string }) => w.tabName !== "ISA_Syn");
    expect(review(report).exitCode).toBe(2);
  });

  it.each([
    [4294967286, 4294967294, 2], [4294967287, 4294967295, 2],
    [4294967287, 4294967296, 3], [4294967288, 4294967296, 3], [4294967295, 4294967303, 3],
  ])("상세 이력 %i개와 최종 행 %i의 상한을 검사한다", (count, row, exitCode) => {
    const report = fixtureReport("ISA", "changed");
    report.sourceRows.detailCounts[0] = count;
    report.warnings.push({ code: "INVALID_HISTORY_TIME", path: "ISA_SYN[" + row + "]" });
    expect(review(report).exitCode).toBe(exitCode);
    if (count > 4294967287) {
      report.warnings.pop();
      expect(review(report)).toEqual(failure(2, "CONTRACT_VIOLATION"));
    }
  });

  it.each([
    "/synthetic/file.json", "/Users/example/Documents/demo.txt", "경로 /var/mock/data",
    "C:\\synthetic\\demo.csv", "d:/demo/sheet.csv", "\\\\mock-host\\share\\input",
    "//mock-host/share/demo", "file:///mock/demo", "FILE://mock-host/share/file", "／mock／test",
    "</Users/example/demo.csv>", "/ Shared/demo.csv", "<//server/share/file>",
    "경로 / Shared/demo.csv", "경로 /tmp", "＜／Users／example／demo.csv＞",
  ])("자유 문자열의 합성 파일 경로를 차단한다 (%#)", value => {
    for (const [group, field] of [["accounts", "name"], ["accounts", "institution"],
      ["holdings", "name"], ["holdings", "symbol"], ["holdings", "tabName"]]) {
      const report = fixtureReport();
      report[group][0][field] = value;
      for (const only of [false, true]) {
        expect(validate(JSON.stringify(report), 0, "", "ISA", only)).toEqual(failure(0, "SENSITIVE_OUTPUT"));
      }
    }
  });

  it.each(["합성 주식/채권 (A-B)", "미국 S/P-500(H)", "합성 A / B (환헤지)",
    "A/B-형 (H)", "주식 / 채권 (A-B)", "주식 /채권 (A-B)", "주식/ 채권 (A-B)", "주식/채권 (A-B)"])(
    "상품명 내부의 슬래시·하이픈·괄호를 허용한다 (%s)", name => {
      const report = fixtureReport();
      report.holdings[0].name = name;
      expect(validate(JSON.stringify(report)).output.data.holdings[0].name).toBe(name);
      expect(validate(JSON.stringify(report), 0, "", "ISA", true)).toEqual({ exitCode: 0, output: {
        status: "SUCCESS", account: "ISA", childExitCode: 0, verification,
      } });
    });

  it("미등록 내부 진단 경로는 원본 위치 검증에서 거부한다", () => {
    const report = fixtureReport("ISA", "missing");
    report.missing[0].path = "/synthetic/test[4].cashBalance";
    expect(review(report)).toEqual(failure(2, "CONTRACT_VIOLATION"));
  });

  it.each(["Summary[4].totalValue", "Summary[6].quantity", "Summary[1].cashBalance", "Summary[999].cashBalance",
    "ISA_SYN.quantity", "ISA_SYN.updatedAt", "Daily_Summary[1].totalValue", "ISA_SYN[8].date"])(
    "존재하는 값이나 불가능한 행에 누락을 더할 수 없다 (%s)", path => {
      const report = fixtureReport("ISA", "missing");
      report.missing.push({ path, reason: "empty" });
      expect(review(report)).toEqual(failure(2));
    });

  it.each(["changed", "future", "badDaily", "missingTime", "invalidDates", "archived", "unconfirmed"])(
    "단일 발생 경고 %s 중복을 거부한다", scenario => {
      const report = fixtureReport("ISA", scenario);
      report.warnings.push({ ...report.warnings[0] });
      expect(review(report)).toEqual(failure(2, "INTEGRITY_MISMATCH"));
    });

  it.each([
    { code: "HISTORY_CONFLICT", tabName: "Daily_Summary", date: "2024-03-01" },
    { code: "HISTORY_CONFLICT", tabName: "ISA_SYN", date: "2024-02-29" },
    { code: "INVALID_HISTORY_TIME", path: "Daily_Summary[1]" },
    { code: "INVALID_HISTORY_TIME", path: "ISA_SYN[8]" },
    { code: "INVALID_HISTORY_TIME", path: "ISA_SYN[999]" },
    { code: "INVALID_CELL", path: "Summary[4].cashBalance" },
    { code: "UNCONFIRMED_QUANTITY", path: "Summary[6]" },
  ])("검증 가능한 행·날짜와 충돌하는 진단을 거부한다 (%#)", warning => {
    const report = fixtureReport("ISA", "changed");
    report.sourceRows.dailyCount += 2;
    report.sourceRows.detailCounts[0] += 2;
    report.warnings.push(warning);
    expect(review(report)).toEqual(failure(2));
  });

  it("같은 원본 행에서 날짜 누락 후 시각 검사까지 진행할 수 없다", () => {
    const report = fixtureReport("ISA", "missingDay");
    report.warnings.push({ code: "INVALID_HISTORY_TIME", path: "ISA_SYN[11]" });
    expect(review(report)).toEqual(failure(2, "INTEGRITY_MISMATCH"));
  });

  it.each([
    ["NETWORK", 599], ["NETWORK", 429], ["GOOGLE_SERVER", 400], ["SHEETS_PERMISSION", 401],
    ["DOCUMENT_RANGE", 403], ["OAUTH", 408], ["OAUTH", 503], ["UNKNOWN", 404],
    ["CREDENTIAL_FILE", 403], ["TARGET_CONFIG", 500], ["RESPONSE_FORMAT", 400],
  ] as const)("생성할 수 없는 %s HTTP %i를 거부한다", (code, status) => {
    expect(validate("", 1, "[" + code + " HTTP " + status + "] " + MESSAGES[code])).toEqual(failure(1, "UNEXPECTED_STDERR"));
  });

  it.each([
    ["GOOGLE_SERVER", 599], ["SHEETS_PERMISSION", 403], ["DOCUMENT_RANGE", 404],
    ["RATE_LIMIT", 403], ["RATE_LIMIT", 429], ["OAUTH", 400], ["UNKNOWN", 418],
  ] as const)("가능한 %s HTTP %i를 보존한다", (code, httpStatus) => {
    expect(validate("", 1, "[" + code + " HTTP " + httpStatus + "] " + MESSAGES[code])).toEqual({
      exitCode: 1, output: { status: "READ_ERROR", childExitCode: 1, account: "ISA",
        diagnostic: { code, httpStatus, message: MESSAGES[code] } },
    });
  });

  it("누락·추가·타입·일반 계약·금융 정합성 오류를 분리한다", () => {
    const report = fixtureReport();
    const json = (fields: object) => validate(JSON.stringify({ ...report, ...fields }));
    expect(json({ latestDaily: undefined })).toEqual(failure(0, "MISSING_FIELD"));
    expect(json({ extra: "DO_NOT_FORWARD" })).toEqual(failure(0, "UNEXPECTED_FIELD"));
    expect(json({ accounts: {} })).toEqual(failure(0, "INVALID_FIELD_TYPE"));
    expect(json({ semantics: {} })).toEqual(failure(0, "CONTRACT_VIOLATION"));
    expect(json({ totals: { ...report.totals, profitLoss: 4 } })).toEqual(failure(0, "INTEGRITY_MISMATCH"));
    expect(validationError("DO_NOT_FORWARD")).toEqual({ exitCode: 3, output: {
      status: "VALIDATION_ERROR", account: null, childExitCode: null, validationCode: "INTERNAL_ERROR",
    } });
  });

  it("정상 명칭도 보수적인 민감 패턴에 걸릴 수 있으며 길이와 일반 계약 오류를 구분한다", () => {
    const report = fixtureReport();
    const name = (value: string) => {
      report.accounts[0].name = value;
      return validate(JSON.stringify(report));
    };
    expect(name("가".repeat(160)).exitCode).toBe(0);
    expect(name("가".repeat(161))).toEqual(failure(0, "STRING_LIMIT_EXCEEDED"));
    expect(name("Token Innovation ETF")).toEqual(failure(0, "SENSITIVE_OUTPUT"));
    expect(name("A".repeat(32))).toEqual(failure(0, "SENSITIVE_OUTPUT"));
    expect(name("  ")).toEqual(failure(0, "CONTRACT_VIOLATION"));
    report.holdings[0].symbol = "가".repeat(48);
    expect(name("일반 명칭").exitCode).toBe(0);
    report.holdings[0].symbol += "가";
    expect(name("일반 명칭")).toEqual(failure(0, "STRING_LIMIT_EXCEEDED"));
    const invalid = fixtureReport("ISA", "missing");
    invalid.missing[0].path = "가".repeat(257);
    expect(review(invalid)).toEqual(failure(2, "STRING_LIMIT_EXCEEDED"));
  });
});
