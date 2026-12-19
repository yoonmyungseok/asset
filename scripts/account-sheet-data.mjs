import Decimal from "decimal.js";

// account-sheets-export.ts의 출력 형식을 따른다. 앱 모듈은 DB와 쓰기 클라이언트를 로드한다.
export const HISTORY_DAYS = 62;
export const DETAIL_HEADER_ROWS = 8;
const DAY = 86_400_000;
const TYPES = { ISA: "중개형 ISA", DC: "DC퇴직연금" };
const ACCOUNT = ["계좌구분", "계좌명", "금융사", "예수금(KRW)", "투자원금(KRW)", "평가금액(KRW)", "평가손익(KRW)", "수익률(%)"];
const HOLDING = ["계좌", "종목명", "티커", "보유수량", "평단가(KRW)", "현재가(KRW)", "투자원금(KRW)", "평가금액(KRW)", "평가손익(KRW)", "수익률(%)", "비중(%)", "시트 탭명"];
const HISTORY = ["기록 날짜", "현재가(KRW)", "평가금액(KRW)", "평가손익(KRW)", "수익률(%)", "갱신 시각"];
const DAILY = [
  "날짜",
  ...["ISA", "DC", "합계"].flatMap(type =>
    ["평가금액", "투자원금", "평가손익", "수익률(%)", ...(type === "합계" ? [] : ["예수금"])].map(label => `${type} ${label}`)),
  "갱신시각",
];
const ACCOUNT_FIELDS = ["totalValue", "investedCost", "profitLoss", "profitRate", "cashBalance"];
const HISTORY_FIELDS = ["currentPrice", "marketValue", "profitLoss", "profitRate"];
export const DETAIL_FIELDS = ["quantity", "avgCostPrice", "currentPrice", "costBasis", "marketValue", "profitLoss", "profitRate"];
const HOLDING_FIELDS = [...DETAIL_FIELDS, "portfolioWeightPct"];
const WON_FIELDS = new Set(["cashBalance", "totalValue", "investedCost", "profitLoss",
  "avgCostPrice", "currentPrice", "costBasis", "marketValue"]);

// 원 단위 안전 정수(최대 16자리)와 0.5원 경계, 수익률의 0.005% 경계를 쓴다.
// 문자열 %는 유한 Number 범위(정수부 최대 309자리)까지 들어올 수 있다.
// 비율을 10^5로 통분하면 경계의 분자는 약 22자리, 분모는 최대 약 314자리다.
// 두 경계의 교차곱 자릿수에 여유를 두되 전역·앱 계산에는 적용하지 않는다.
const RateDecimal = Decimal.clone({ precision: 360 });

export class SheetFormatError extends Error {}

const blank = value => value == null || (typeof value === "string" && !value.trim());
const matches = (row, header) => header.every((label, i) => row?.[i] === label);
const rounded = value => Number(value.toFixed(8));

/** 시리얼은 KST 벽시계 값이다. UTC 연산으로 호스트 시간대의 영향을 제거한다. */
export function sheetTime(value, dateOnly = false) {
  let iso;
  if (typeof value === "number" && value >= 1 && value < 2958466) {
    const ms = Date.UTC(1899, 11, 30) + Math.round(value * DAY);
    iso = new Date(ms).toISOString().replace(/(?:\.000)?Z$/, "");
  } else if (typeof value === "string") {
    iso = value.trim();
    if (!dateOnly) iso = iso.replace(" ", "T").replace(/\+09:00$/, "");
    const pattern = dateOnly ? /^\d{4}-\d\d-\d\d$/ : /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?$/;
    if (!pattern.test(iso)) return null;
    const date = new Date(iso + (dateOnly ? "T00:00:00Z" : "Z"));
    if (!Number.isFinite(date.getTime()) || !date.toISOString().startsWith(iso)) return null;
    iso = date.toISOString().replace(/(?:\.000)?Z$/, "");
  } else return null;
  return dateOnly ? iso.slice(0, 10) : iso + "+09:00";
}

function recordMissing(value, path, issues) {
  issues.missing.push({ path, reason: value == null ? "missing" : "empty" });
  return null;
}

// account-sheets-export.ts의 roundWon / roundRate를 적용한 원천 필드에만 사용한다.
// 수량은 별도 단위이며 totals, 계좌 유형 내 비중 등 재계산 값은 대상이 아니다.
export function validSourcePrecision(key, value) {
  if (WON_FIELDS.has(key)) return Number.isInteger(value);
  if (key === "profitRate" || key === "portfolioWeightPct") return value === Number(value.toFixed(2));
  return true;
}

function cell(value, path, issues, kind = "number") {
  if (blank(value)) return recordMissing(value, path, issues);
  if (kind === "text") {
    if (typeof value === "string" || Number.isSafeInteger(value)) return String(value);
    issues.warnings.push({ code: "INVALID_CELL", path });
    return null;
  }
  const percent = kind === "percent";
  if (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER) {
    if (!percent) return value;
    // 비율 셀의 ×100 변환 오차만 흡수한다. 8자리 반올림으로 잘못된 원본을 숨기지 않는다.
    const scaled = value * 100;
    const displayed = Number(scaled.toFixed(2));
    return Math.abs(scaled - displayed) <= 2 * Number.EPSILON * Math.abs(scaled) ? displayed : scaled;
  }
  if (percent && typeof value === "string" && /^-?\d+(\.\d+)?%$/.test(value.trim())) {
    const n = Number(value.trim().slice(0, -1));
    // 숫자로 바꾸면서 위반이 사라지는 경우만 여기서 차단한다. 나머지는 필드별로 진단한다.
    const lostPrecision = /\.\d{2}\d*[1-9]/.test(value) && validSourcePrecision("profitRate", n);
    if (Number.isFinite(n) && !lostPrecision) return n;
  }
  issues.warnings.push({ code: "INVALID_CELL", path });
  return null;
}

// Summary와 종목 탭은 퍼센트 셀, Daily_Summary는 이미 퍼센트 단위인 숫자다.
function measures(values, fields, path, issues, daily = false) {
  return Object.fromEntries(fields.map((key, index) => {
    const percent = !daily && ["profitRate", "portfolioWeightPct"].includes(key);
    const location = `${path}.${key}`;
    const value = cell(values[index], location, issues, percent ? "percent" : "number");
    // 이력 수치는 유지해 금액·수익률 불일치와 정밀도 위반을 함께 재검증한다.
    if (!daily && fields !== HISTORY_FIELDS && value !== null && !validSourcePrecision(key, value)) {
      issues.warnings.push({ code: "INVALID_CELL", path: location });
      return [key, null];
    }
    return [key, value];
  }));
}

function headerIndex(rows, header) {
  const index = rows.findIndex(row => matches(row, header));
  if (index < 0 || rows.slice(index + 1).some(row => matches(row, header))) throw new SheetFormatError();
  return index;
}

export function parseSummary(rows, account) {
  const syncedAt = sheetTime(rows[1]?.[1]);
  const a = headerIndex(rows, ACCOUNT);
  const h = headerIndex(rows, HOLDING);
  if (!Object.hasOwn(TYPES, account) || rows[1]?.[0] !== "최종 동기화 시각" || !syncedAt || a < 2 || h <= a) {
    throw new SheetFormatError();
  }
  const issues = { warnings: [], missing: [] };
  const accounts = [];
  const holdings = [];
  // 헤더 위치와 타 계좌 행이 가변적이므로 진단 대조에 필요한 행 번호만 보존한다.
  const summaryRows = { accounts: [], holdings: [], unconfirmed: [] };
  const counts = new Map();
  const stringTabs = new Set();
  for (let i = a + 1; i < h; i++) {
    const row = rows[i];
    if (row.every(blank) || String(row[0]).startsWith("[종목별 상세 요약]")) continue;
    if (!Object.values(TYPES).includes(row[0])) throw new SheetFormatError();
    if (row[0] !== TYPES[account]) continue;
    const path = `Summary[${i + 1}]`;
    summaryRows.accounts.push(i + 1);
    accounts.push({
      name: cell(row[1], path + ".name", issues, "text"),
      institution: blank(row[2]) ? null : cell(row[2], path + ".institution", issues, "text"),
      ...measures([row[5], row[4], row[6], row[7], row[3]], ACCOUNT_FIELDS, path, issues),
    });
  }
  if (!accounts.length) issues.warnings.push({ code: "ACCOUNT_NOT_FOUND" });

  let count = 0;
  for (let i = h + 1; i < rows.length; i++) {
    const row = rows[i];
    if (row.every(blank)) continue;
    if (!Object.hasOwn(TYPES, row[0])) throw new SheetFormatError();
    count++;
    const tab = row[11];
    if (typeof tab === "string" || Number.isSafeInteger(tab)) {
      const key = String(tab).toLowerCase();
      if (typeof tab === "string") stringTabs.add(key);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    if (row[0] !== account) continue;
    const path = `Summary[${i + 1}]`;
    const values = measures(row.slice(3, 11), HOLDING_FIELDS, path, issues);
    if (values.quantity == null || values.quantity <= 0) {
      summaryRows.unconfirmed.push(i + 1);
      issues.warnings.push({ code: "UNCONFIRMED_QUANTITY", path });
      continue;
    }
    summaryRows.holdings.push(i + 1);
    holdings.push({
      name: cell(row[1], path + ".name", issues, "text"),
      symbol: cell(row[2], path + ".symbol", issues, "text"),
      numericSymbol: Number.isSafeInteger(row[2]),
      tabName: cell(tab, path + ".tabName", issues, "text"),
      ...values,
    });
  }
  if (rows[1][4] !== count) issues.warnings.push({ code: "HOLDING_COUNT_MISMATCH" });

  // 계좌 유형 간 충돌도 검사한다. 같은 탭을 각 종목의 상세 정보로 복제하지 않는다.
  const tabs = [];
  for (const name of new Set(holdings.map(item => item.tabName))) {
    const key = name?.toLowerCase();
    // 정수 셀만으로는 탭을 조회하지 않되 같은 문자열 탭과의 충돌에는 포함한다.
    if (!name || !stringTabs.has(key) || /^(summary|daily_summary)$/i.test(name)) {
      issues.warnings.push({ code: "INVALID_TAB", tabName: name });
    } else if (counts.get(key) > 1) {
      issues.warnings.push({ code: "TAB_COLLISION", tabName: name });
    } else tabs.push(name);
  }
  return { account, syncedAt, accounts, holdings, tabs, issues, summaryRows };
}

/** 날짜마다 유효한 최종 기록을 선택한다. 같은 시각에 값이 다르면 순서로 결정하지 않는다. */
function history(rows, period, issues, tabName = "Daily_Summary") {
  const daily = tabName === "Daily_Summary";
  const byDate = new Map();
  const invalidPrecision = [];
  let invalidDates = 0;
  for (const [i, row] of rows.entries()) {
    const { date: raw, updatedAt: stamp, values } = row;
    if ([raw, stamp, ...values].every(blank)) continue;
    const path = `${tabName}[${i + (daily ? 2 : DETAIL_HEADER_ROWS + 1)}]`;
    const date = sheetTime(raw, true);
    if (!date) {
      if (blank(raw)) recordMissing(raw, path + ".date", issues);
      invalidDates++;
      continue;
    }
    // 최근 구간이 비어도 Daily_Summary의 마지막 유효 기록 한 건은 식별한다.
    const historic = date < period.from;
    if (historic && !daily) continue;
    const updatedAt = sheetTime(stamp);
    if (!historic && blank(stamp)) recordMissing(stamp, path + ".updatedAt", issues);
    if (date > period.to || !updatedAt || updatedAt.slice(0, 10) < date) {
      if (!historic) issues.warnings.push({ code: "INVALID_HISTORY_TIME", path });
      continue;
    }
    const diagnostics = historic ? { warnings: [], missing: [] } : issues;
    const fields = daily ? ACCOUNT_FIELDS : HISTORY_FIELDS;
    const data = measures(values, fields, path, diagnostics, daily);
    if (Object.values(data).includes(null)) continue;
    const entry = { date, updatedAt, ...data };
    if (!historic) {
      const invalid = fields.filter(key => !validSourcePrecision(key, data[key]));
      if (invalid.length) invalidPrecision.push({ entry, path, invalid });
    }
    const previous = byDate.get(date);
    if (!previous || updatedAt > previous.updatedAt) {
      byDate.set(date, entry);
    } else if (updatedAt === previous.updatedAt && Object.keys(data).some(k => data[k] !== previous[k])) {
      byDate.set(date, { date, updatedAt, conflict: true });
    }
  }
  // 같은 날짜의 다른 갱신으로 대체된 행은 최종 이력에서 재검산할 수 없다.
  for (const { entry, path, invalid } of invalidPrecision) {
    const selected = byDate.get(entry.date);
    if (selected === entry || selected.conflict) continue;
    for (const key of invalid) issues.warnings.push({ code: "INVALID_CELL", path: path + "." + key });
  }
  if (invalidDates) issues.warnings.push({ code: "INVALID_DATES", tabName, count: invalidDates });
  return [...byDate.values()].filter(row => {
    if (!row.conflict) return true;
    if (row.date >= period.from) issues.warnings.push({ code: "HISTORY_CONFLICT", tabName, date: row.date });
    return false;
  }).sort((a, b) => a.date.localeCompare(b.date));
}

function compare(issues, path, actual, expected, tolerance = 0) {
  if (actual == null || expected == null || Math.abs(actual - expected) > tolerance) {
    issues.warnings.push({ code: "VALUE_MISMATCH", path, tolerance });
  }
}

// 원본 원금 x > 0에서 손익은 표시 손익 구간, 평가액 구간 - x, 수익률 구간 × x의
// 교집합에 있어야 한다. 각 하한 ≤ 각 상한을 x의 일차 부등식으로 바꿔 동시에 푼다.
// ROUND_HALF_UP은 양수의 하한, 음수의 상한만 포함한다. 0은 양쪽 끝을 제외한다.
function possibleRate(value, cost, profit, rate) {
  let low = RateDecimal.max(0, new RateDecimal(cost).minus(0.5));
  let high = new RateDecimal(cost).plus(0.5);
  let lowClosed = low.gt(0);
  let highClosed = false;

  // a × x ≤ b (경계 제외 시 <). 음수 계수에서는 부등호 방향이 바뀐다.
  function restrict(a, b, closed) {
    if (a.isZero()) return closed ? b.gte(0) : b.gt(0);
    const bound = b.div(a);
    if (a.gt(0) && bound.lte(high)) {
      highClosed = closed && (bound.lt(high) || highClosed);
      high = bound;
    } else if (a.lt(0) && bound.gte(low)) {
      lowClosed = closed && (bound.gt(low) || lowClosed);
      low = bound;
    }
    return low.lt(high) || (low.eq(high) && lowClosed && highClosed);
  }

  const p = new RateDecimal(profit);
  const minRate = new RateDecimal(rate).minus("0.005").div(100);
  const maxRate = new RateDecimal(rate).plus("0.005").div(100);
  // 손익 구간과 수익률 × x 구간이 겹쳐야 한다.
  if (!restrict(minRate, p.plus(0.5), rate > 0 && profit < 0) ||
      !restrict(maxRate.neg(), new RateDecimal(0.5).minus(p), rate < 0 && profit > 0)) return false;
  // 금액 자체의 허용 오차 위반은 VALUE_MISMATCH로 별도 진단한다.
  if (value == null || Math.abs(value - cost - profit) > 1) return true;
  const v = new RateDecimal(value);
  // 평가액 구간이 x + 손익, (1 + 수익률) × x 양쪽과 겹쳐야 한다.
  return restrict(new RateDecimal(1), v.minus(p).plus(1), value < 0 && profit > 0) &&
    restrict(new RateDecimal(-1), p.minus(v).plus(1), value > 0 && profit < 0) &&
    restrict(minRate.plus(1), v.plus(0.5), rate > 0 && value < 0) &&
    restrict(maxRate.plus(1).neg(), new RateDecimal(0.5).minus(v), rate < 0 && value > 0);
}

function checkRate(issues, path, { totalValue, investedCost, profitLoss, profitRate }) {
  if (investedCost == null || profitLoss == null || profitRate == null) return;
  // 원본 원금이 0 이하면 내보내기 수익률은 0이다. 표시 원금 0에는 소액 양수도 포함된다.
  // 평가액이 손익보다 크게 표시되면 반올림 전 원금은 반드시 양수다.
  if (investedCost <= 0 && profitRate === 0 && (totalValue == null || totalValue <= profitLoss)) return;
  if (investedCost < 0 || !possibleRate(totalValue, investedCost, profitLoss, profitRate)) {
    issues.warnings.push({ code: "RATE_MISMATCH", path });
  }
}

function checkHistoryPrecision(issues, row, fields, path) {
  for (const key of fields) {
    if (key !== "profitRate" && !validSourcePrecision(key, row[key])) {
      issues.warnings.push({ code: "VALUE_MISMATCH", path: path + "." + key, tolerance: 0 });
    }
  }
  const ratePath = path + ".profitRate";
  if (!validSourcePrecision("profitRate", row.profitRate)) {
    issues.warnings.push({ code: "RATE_MISMATCH", path: ratePath });
  } else if (fields === ACCOUNT_FIELDS) {
    // 종목 이력에는 과거 원금이 없어 일별 계좌 이력에서만 수익률을 재검산한다.
    checkRate(issues, ratePath, row);
  }
}

function checkLatest(rows, summary, source, fields, tabName, tolerance = 0) {
  if (fields === HISTORY_FIELDS) {
    rows.forEach((row, i) => checkHistoryPrecision(summary.issues, row, fields, `${tabName}.history[${i}]`));
  }
  const latest = rows.at(-1);
  if (!latest || latest.updatedAt !== summary.syncedAt || latest.date !== summary.syncedAt.slice(0, 10) ||
      rows.some(row => row.updatedAt > summary.syncedAt)) {
    summary.issues.warnings.push({ code: "HISTORY_OUT_OF_SYNC", tabName });
    return;
  }
  for (const key of fields) {
    compare(summary.issues, `${tabName}.latest.${key}`, latest[key], source[key], key === "profitRate" ? 0 : tolerance);
  }
}

// USER_ENTERED로 저장된 숫자 티커는 선행 0이 사라질 수 있다.
// Summary 탭명과 종목 제목이 모두 뒷받침할 때만 원래 문자열을 사용한다.
function holdingWithDetail({ numericSymbol, ...item }, details, summary, period, totalValue) {
  const rows = details.get(item.tabName);
  if (numericSymbol && item.symbol && rows) {
    const prefix = summary.account + "_";
    const candidate = item.tabName.slice(prefix.length);
    if (item.tabName.startsWith(prefix) && /^0\d+$/.test(candidate) &&
        String(Number(candidate)) === item.symbol &&
        rows[0]?.[0] === `📈 ${summary.account} - ${item.name} (${candidate})`) {
      item.symbol = candidate;
    }
  }
  return {
    ...item,
    accountTypeWeightPct: percent(item.marketValue, totalValue),
    detail: rows ? holdingDetail(rows, item, summary, period) : null,
  };
}

function holdingDetail(rows, item, summary, period) {
  const { issues, account, syncedAt } = summary;
  const { tabName } = item;
  const title = `📈 ${account} - ${item.name} (${item.symbol})`;
  if (rows[0]?.[0] !== title || rows[1]?.[0] !== "최종 갱신시각" || rows[1]?.[3] !== "보유 상태" ||
      rows[1]?.[4] !== "보유 중" || rows[2]?.[0] !== "총 보유수량" || rows[2]?.[3] !== "평균 매수가(KRW)" ||
      rows[3]?.[0] !== "현재 시장가(KRW)" || rows[3]?.[3] !== "총 매수원금(KRW)" ||
      rows[4]?.[0] !== "현재 평가금액(KRW)" || rows[4]?.[3] !== "평가 손익(KRW)" ||
      !matches(rows[7], HISTORY)) {
    issues.warnings.push({ code: "INVALID_HOLDING_HEADER", tabName });
    return null;
  }
  const updatedAt = sheetTime(rows[1][1]);
  if (blank(rows[1][1])) recordMissing(rows[1][1], tabName + ".updatedAt", issues);
  if (!updatedAt || updatedAt !== syncedAt) issues.warnings.push({ code: "HOLDING_OUT_OF_SYNC", tabName });
  const detail = measures([
    rows[2][1], rows[2][4], rows[3][1], rows[3][4], rows[4][1], rows[4][4], rows[4][5],
  ], DETAIL_FIELDS, tabName, issues);
  for (const key of DETAIL_FIELDS) compare(issues, `${tabName}.${key}`, detail[key], item[key]);
  const records = rows.slice(DETAIL_HEADER_ROWS).map(row => ({ date: row[0], values: row.slice(1, 5), updatedAt: row[5] }));
  const recent = history(records, period, issues, tabName);
  checkLatest(recent, summary, item, HISTORY_FIELDS, tabName);
  return { updatedAt, status: rows[1][4], ...detail, history: recent };
}

function sum(rows, key) {
  if (rows.some(row => row[key] == null)) return null;
  return rows.reduce((total, row) => total + row[key], 0);
}

function percent(value, base) {
  return value != null && base > 0 ? rounded(value / base * 100) : null;
}

function aggregate(summary) {
  const { accounts, holdings, issues } = summary;
  const totals = {};
  for (const key of ACCOUNT_FIELDS) {
    if (key !== "profitRate") totals[key] = accounts.length ? sum(accounts, key) : null;
  }
  totals.profitRate = accounts.length === 1 ? accounts[0].profitRate : percent(totals.profitLoss, totals.investedCost);
  totals.cashWeightPct = percent(totals.cashBalance, totals.totalValue);
  // 계좌와 종목은 각각 원 단위로 반올림된다. 합계 양쪽 항의 최대 오차는 항당 0.5원이다.
  for (const [key, field] of [["totalValue", "marketValue"], ["investedCost", "costBasis"], ["profitLoss", "profitLoss"]]) {
    const cash = key !== "profitLoss";
    const value = sum(holdings, field);
    const balance = cash ? totals.cashBalance : 0;
    const tolerance = holdings.length ? Math.floor((holdings.length + accounts.length * (cash ? 2 : 1)) / 2) : 0;
    compare(issues, `totals.${key}`, totals[key], value == null || balance == null ? null : value + balance, tolerance);
  }
  for (const [i, row] of accounts.entries()) {
    checkRate(issues, `accounts[${i}].profitRate`, row);
    if (row.totalValue != null && row.investedCost != null) {
      compare(issues, `accounts[${i}].profitLoss`, row.profitLoss, row.totalValue - row.investedCost, 1);
    }
  }
  for (const [i, row] of holdings.entries()) {
    checkRate(issues, `holdings[${i}].profitRate`, { ...row, totalValue: row.marketValue, investedCost: row.costBasis });
    if (row.marketValue != null && row.costBasis != null) {
      compare(issues, `holdings[${i}].profitLoss`, row.profitLoss, row.marketValue - row.costBasis, 1);
    }
  }
  return totals;
}

export const SEMANTICS = Object.freeze({
  currency: "KRW", timezone: "Asia/Seoul", rates: "%",
  totalValue: "예수금 포함 평가금액",
  investedCost: "예수금과 보유 종목 매수원금의 합계. 누적 납입금은 제공되지 않음",
  profitRate: "복수 계좌의 totals 수익률은 표시된 손익 합계와 투자원금 합계로 계산",
  latestDaily: "마지막 유효 일별 기록 한 건. 최근 구간 밖이면 동기화 경고",
  portfolioWeightPct: "원본 ISA와 DC 합산 평가금액 기준",
  accountTypeWeightPct: "요청 유형의 예수금 포함 평가금액 기준",
  aggregation: "종목 및 일별 기록은 계좌 유형 단위. 개별 계좌 연결 정보 없음",
});

export function historyPeriod(asOfDate) {
  return {
    from: new Date(Date.parse(asOfDate) - (HISTORY_DAYS - 1) * DAY).toISOString().slice(0, 10),
    to: asOfDate, days: HISTORY_DAYS,
  };
}

// 생성기와 검증기가 동일하게 볼 수 있는 최근 이력과 마지막 유효 행만 재계산한다.
export function checkDaily(recent, latest, summary, totals) {
  const { accounts, issues } = summary;
  // 복수 계좌의 개별 원 단위 금액만으로는 원본 합산 수익률을 정확히 복원할 수 없다.
  const keys = ACCOUNT_FIELDS.filter(k => k !== "profitRate" || accounts.length === 1);
  checkLatest(recent, summary, totals, keys, "Daily_Summary", Math.floor(accounts.length / 2));
  for (const [i, row] of recent.entries()) {
    const path = i === recent.length - 1 ? "Daily_Summary.latest" : `dailyHistory[${i}]`;
    compare(issues, `dailyHistory[${i}].profitLoss`, row.profitLoss, row.totalValue - row.investedCost, 1);
    checkHistoryPrecision(issues, row, ACCOUNT_FIELDS, path);
  }
  if (!recent.length && latest) {
    checkHistoryPrecision(issues, latest, ACCOUNT_FIELDS, "Daily_Summary.latest");
  }
}

// 출력 계약에서도 같은 합산·반올림·동기화 기준을 사용한다.
export { ACCOUNT_FIELDS, HISTORY_FIELDS, HOLDING_FIELDS, aggregate, percent, compare, checkLatest };

/** Summary가 먼저, 종목 탭과 Daily_Summary가 차례로 기록되므로 여러 신호를 대조한다. */
export function buildReport(summary, header, daily, details, before, after, now) {
  const { account, accounts, holdings, syncedAt, issues } = summary;
  const asOfDate = syncedAt.slice(0, 10);
  const period = historyPeriod(asOfDate);
  const queriedAt = new Date(now.getTime() + 9 * 3600000).toISOString().replace(/Z$/, "+09:00");
  const summaryUnchanged = JSON.stringify(before) === JSON.stringify(after);
  if (!summaryUnchanged) issues.warnings.push({ code: "SUMMARY_CHANGED" });
  if (syncedAt > queriedAt) issues.warnings.push({ code: "FUTURE_SYNC" });
  const totals = aggregate(summary);
  let dailyHistory = [];
  let latestDaily = null;
  if (!matches(header, DAILY)) {
    issues.warnings.push({ code: "INVALID_DAILY_HEADER" });
  } else {
    const records = history(daily, period, issues);
    dailyHistory = records.filter(row => row.date >= period.from);
    latestDaily = records.at(-1) ?? null;
    // 최근 행이 없으면 checkLatest 자체가 동기화 경고를 낸다.
    if (dailyHistory.length && records.some(row => row.date < period.from && row.updatedAt > syncedAt)) {
      issues.warnings.push({ code: "ARCHIVED_DAILY_OUT_OF_SYNC" });
    }
    checkDaily(dailyHistory, latestDaily, summary, totals);
  }
  const currentHoldings = holdings.map(item => holdingWithDetail(item, details, summary, period, totals.totalValue));
  return {
    account, queriedAt, syncedAt, asOfDate, period, accounts, totals, holdings: currentHoldings,
    dailyHistory, latestDaily,
    // 내부 진단용 위치 정보는 공통 실행기의 결과에 포함하지 않는다.
    sourceRows: {
      ...summary.summaryRows, dailyCount: daily.length,
      detailCounts: currentHoldings.map(item => item.detail ? details.get(item.tabName).length - DETAIL_HEADER_ROWS : null),
    },
    semantics: { ...SEMANTICS },
    integrity: {
      status: issues.warnings.length || issues.missing.length ? "needs_review" : "checks_passed",
      atomicityGuaranteed: false, summaryUnchanged, syncedAtAfter: sheetTime(after[1]?.[1]),
    },
    ...issues,
  };
}
