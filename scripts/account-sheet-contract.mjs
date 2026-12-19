import { isDeepStrictEqual } from "node:util";
import {
  ACCOUNT_FIELDS, DETAIL_FIELDS, DETAIL_HEADER_ROWS, HISTORY_FIELDS, HOLDING_FIELDS, SEMANTICS,
  aggregate, checkDaily, checkLatest, compare, historyPeriod, percent, sheetTime, validSourcePrecision,
} from "./account-sheet-data.mjs";
import { containsTargetId, MESSAGES, possibleDiagnostic, REVIEW_MESSAGE } from "./read-google-sheet.mjs";

const EXIT_CODES = { SUCCESS: 0, READ_ERROR: 1, NEEDS_REVIEW: 2, VALIDATION_ERROR: 3 };
const VALIDATION_CODES = new Set([
  "INVALID_ARGUMENTS", "SPAWN_FAILED", "CHILD_SIGNALED", "TIMEOUT", "TERMINATION_UNCONFIRMED",
  "STDOUT_LIMIT_EXCEEDED", "STDERR_LIMIT_EXCEEDED", "STREAM_ERROR", "INVALID_UTF8", "INVALID_JSON",
  "DUPLICATE_JSON_KEY", "MISSING_FIELD", "UNEXPECTED_FIELD", "INVALID_FIELD_TYPE", "ACCOUNT_MISMATCH",
  "EXIT_STATUS_MISMATCH", "UNEXPECTED_STDERR", "INTEGRITY_MISMATCH", "SENSITIVE_OUTPUT",
  "STRING_LIMIT_EXCEEDED", "UNSAFE_ENVIRONMENT", "CONTRACT_VIOLATION", "INTERNAL_ERROR",
]);

function result(status, account, childExitCode, fields) {
  return { exitCode: EXIT_CODES[status], output: { status, account, childExitCode, ...fields } };
}

export function validationError(code = "INTERNAL_ERROR", account = null, childExitCode = null, unconfirmed = false) {
  return result("VALIDATION_ERROR", ["ISA", "DC"].includes(account) ? account : null,
    Number.isSafeInteger(childExitCode) && childExitCode >= 0 ? childExitCode : null, {
      validationCode: VALIDATION_CODES.has(code) ? code : "INTERNAL_ERROR",
      ...(unconfirmed ? { terminationStatus: "TERMINATION_UNCONFIRMED" } : {}),
    });
}

class ContractError extends Error {
  constructor(code) {
    super();
    this.code = code;
  }
}

function requireValid(condition, code = "CONTRACT_VIOLATION") {
  if (!condition) throw new ContractError(code);
}

function shape(value, keys) {
  requireValid(value !== null && typeof value === "object" && !Array.isArray(value), "INVALID_FIELD_TYPE");
  requireValid(keys.every(key => Object.hasOwn(value, key)), "MISSING_FIELD");
  requireValid(Object.keys(value).length === keys.length, "UNEXPECTED_FIELD");
}

function array(value) {
  requireValid(Array.isArray(value), "INVALID_FIELD_TYPE");
  return value;
}

function consistent(condition) {
  requireValid(condition, "INTEGRITY_MISMATCH");
}

// 출력 가능한 자유 문자열은 계좌명·금융사·종목명·티커뿐이다. 패턴 검사는 추가 방어선이다.
const SECRET = /@|https?:\/\/|-----BEGIN|private[_ -]?key|client[_ -]?email|authorization|bearer\b|api[_ -]?key|password|secret|token|cookie\s*[:=]|google_\w+|ya29\.|AIza[\w-]+|eyJ[\w-]+\.|[\w-]{32,}/i;
const INTERNAL = /process\.env|(?:spreadsheet|document|doc)[_ -]?id|stack[_ -]?trace|error\s*:|(?:^|\s)at\s+.+:\d+:\d+|[A-Z][A-Z0-9_]+=/i;
// 시작·인용 구분자 뒤의 /는 공백이 끼어도 경로다. 공백 뒤의 /단어는
// '주식 /채권 (A-B)'처럼 괄호로 끝나는 단일 상품 분류일 때만 예외로 둔다.
const FILE_PATH = /file:\/|[a-z]:[\\/]|\\\\[^\\/\s]+[\\/]|(?:^|[<"'([{=:,])\s*\/\s*\S/i;
const INLINE_PATH = /\s\/(?![\p{L}\p{N}-]+\s*\([\p{L}\p{N} -]+\)\s*$)(?:\S|\s+[^\s/]*[/.])/u;
function label(value, limit = 160, diagnostic = false) {
  requireValid(typeof value === "string", "INVALID_FIELD_TYPE");
  requireValid(value.length <= limit, "STRING_LIMIT_EXCEEDED");
  const normalized = value.normalize("NFKC");
  if (!diagnostic) requireValid(!FILE_PATH.test(normalized) && !INLINE_PATH.test(normalized), "SENSITIVE_OUTPUT");
  requireValid(!/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) &&
    !containsTargetId(value) && !SECRET.test(normalized) && !INTERNAL.test(normalized), "SENSITIVE_OUTPUT");
  requireValid(value.trim().length > 0);
  return value;
}

function date(value) {
  requireValid(typeof value === "string", "INVALID_FIELD_TYPE");
  requireValid(value === sheetTime(value, true));
  return value;
}

function timestamp(value, query = false) {
  // 조회 시각은 항상 밀리초 세 자리, 시트 시각은 .000을 생략한다.
  requireValid(typeof value === "string", "INVALID_FIELD_TYPE");
  requireValid(value.endsWith("+09:00"));
  if (query) requireValid(/\.\d{3}\+09:00$/.test(value));
  const expected = query ? value.replace(".000+09:00", "+09:00") : value;
  requireValid(sheetTime(value) === expected);
  return value;
}

function numbers(row, fields, onNull, daily = false) {
  return Object.fromEntries(fields.map(key => {
    const value = row[key];
    if (value === null && onNull) onNull(key);
    else {
      const percentCell = !daily && (key === "profitRate" || key === "portfolioWeightPct");
      requireValid(Number.isFinite(value) && (percentCell || Math.abs(value) <= Number.MAX_SAFE_INTEGER), "INVALID_FIELD_TYPE");
      // 이력은 checkDaily/checkLatest에서 금융 경고까지 재현한다. 요약·상세 오류는 null이어야 한다.
      if (onNull) consistent(validSourcePrecision(key, value));
    }
    return [key, value];
  }));
}

function historyRow(row, fields) {
  shape(row, ["date", "updatedAt", ...fields]);
  const day = date(row.date);
  const updatedAt = timestamp(row.updatedAt);
  requireValid(updatedAt.slice(0, 10) >= day);
  return { date: day, updatedAt, ...numbers(row, fields, null, fields === ACCOUNT_FIELDS) };
}

function history(rows, fields, period) {
  requireValid(array(rows).length <= period.days);
  let previous = "";
  return rows.map(row => {
    const entry = historyRow(row, fields);
    requireValid(entry.date >= period.from && entry.date <= period.to && entry.date > previous);
    previous = entry.date;
    return entry;
  });
}

const WARNING_KEYS = {
  ARCHIVED_DAILY_OUT_OF_SYNC: [], ACCOUNT_NOT_FOUND: [], HOLDING_COUNT_MISMATCH: [], SUMMARY_CHANGED: [], FUTURE_SYNC: [],
  INVALID_DAILY_HEADER: [], INVALID_CELL: ["path"], UNCONFIRMED_QUANTITY: ["path"],
  INVALID_HISTORY_TIME: ["path"], INVALID_TAB: ["tabName"], TAB_COLLISION: ["tabName"],
  INVALID_HOLDING_HEADER: ["tabName"], HOLDING_OUT_OF_SYNC: ["tabName"], HISTORY_OUT_OF_SYNC: ["tabName"],
  INVALID_DATES: ["tabName", "count"], HISTORY_CONFLICT: ["tabName", "date"],
  VALUE_MISMATCH: ["path", "tolerance"], RATE_MISMATCH: ["path"],
};
const DERIVED_CODES = new Set(["VALUE_MISMATCH", "RATE_MISMATCH", "HISTORY_OUT_OF_SYNC", "HOLDING_OUT_OF_SYNC"]);

function checkWarning(item, period, tabs, historyTabs) {
  requireValid(item && typeof item.code === "string" && Object.hasOwn(WARNING_KEYS, item.code));
  shape(item, ["code", ...WARNING_KEYS[item.code]]);
  if ("tabName" in item) {
    if (!(item.code === "INVALID_TAB" && item.tabName === null)) label(item.tabName);
    const historyWarning = ["INVALID_DATES", "HISTORY_CONFLICT", "HISTORY_OUT_OF_SYNC"].includes(item.code);
    requireValid((historyWarning ? historyTabs : tabs).has(item.tabName));
  }
  // 내부 경로는 아래에서 원본 행·필드 또는 재계산한 경고 경로와 정확히 대조한다.
  if ("path" in item) label(item.path, 256, true);
  if ("count" in item) requireValid(Number.isSafeInteger(item.count) && item.count > 0);
  if ("tolerance" in item) requireValid(Number.isSafeInteger(item.tolerance) && item.tolerance >= 0);
  if ("date" in item) requireValid(date(item.date) >= period.from && item.date <= period.to);
}

// Summary는 가변 헤더와 다른 계좌 행을 건너뛴다. 출력의 null과 실제 행·필드를 일대일로 연결한다.
function summaryPaths(report) {
  const rows = report.sourceRows;
  shape(rows, ["accounts", "holdings", "unconfirmed", "dailyCount", "detailCounts"]);
  const paths = new Map();
  function index(indices, first, items, fields) {
    if (items) consistent(indices.length === items.length);
    let previous = first - 1;
    for (const [i, n] of indices.entries()) {
      requireValid(Number.isSafeInteger(n) && n > previous && n <= 0xffffffff);
      const path = "Summary[" + n + "]";
      consistent(!paths.has(path));
      paths.set(path, { row: items?.[i], fields });
      previous = n;
    }
    return previous;
  }
  const last = index(array(rows.accounts), 4, report.accounts, ["name", "institution", ...ACCOUNT_FIELDS]);
  index(array(rows.holdings), last + 2, report.holdings, ["name", "symbol", "tabName", ...HOLDING_FIELDS]);
  index(array(rows.unconfirmed), last + 2, null, HOLDING_FIELDS);
  consistent(array(rows.detailCounts).length === report.holdings.length);
  return paths;
}

function diagnostics(report, period, review) {
  const { warnings, missing, sourceRows } = report;
  requireValid(review === !!(array(warnings).length + array(missing).length), "EXIT_STATUS_MISMATCH");
  const paths = summaryPaths(report);
  const tabs = new Map();
  const tabCounts = new Map();
  const historyTabs = new Map();
  function addHistory(name, rows, count, headerRows = 0) {
    // 상세 탭은 헤더 8행을 포함한 배열에서 잘라낸다. 일별 배열은 A2부터 별도 조회한다.
    requireValid(Number.isSafeInteger(count) && count >= 0 && count <= 0xffffffff - headerRows);
    const first = headerRows ? headerRows + 1 : 2;
    const last = first - 1 + count;
    const dates = new Set(array(rows).map(row => row?.date));
    historyTabs.set(name, { first, last, count, dates, invalid: 0, missingDates: 0, conflicts: 0, rows: new Map() });
  }
  requireValid(Number.isSafeInteger(sourceRows.dailyCount) && sourceRows.dailyCount >= 0 && sourceRows.dailyCount <= 0xffffffff);
  if (!warnings.some(w => w?.code === "INVALID_DAILY_HEADER")) {
    addHistory("Daily_Summary", report.dailyHistory, sourceRows.dailyCount);
  }
  for (const [i, item] of report.holdings.entries()) {
    const name = item.tabName;
    if (name !== null) {
      const key = label(name).toLowerCase();
      tabCounts.set(key, (tabCounts.get(key) ?? 0) + 1);
    }
    tabs.set(name, item.detail);
    if (item.detail === null) consistent(sourceRows.detailCounts[i] === null);
    else addHistory(name, item.detail.history, sourceRows.detailCounts[i], DETAIL_HEADER_ROWS);
  }
  // 상세가 없는 종목도 충돌 그룹에 포함한다. 원래 표기별 진단은 아래에서 대조한다.
  for (const { tabName, detail } of report.holdings) {
    if (tabName && tabCounts.get(tabName.toLowerCase()) > 1) consistent(detail === null);
  }

  const codes = new Set();
  const reasons = new Set();
  const cells = new Set();
  const unique = new Set();
  const unconfirmed = new Set(sourceRows.unconfirmed.map(n => "Summary[" + n + "]"));
  const unavailable = new Set();
  // 날짜 누락, 시각 오류, 값 오류는 history()의 서로 다른 분기다.
  function historyIssue(location, kind) {
    const match = /^(.+)\[([1-9]\d*)\]$/.exec(location);
    const info = match && historyTabs.get(match[1]);
    requireValid(info && Number(match[2]) >= info.first && Number(match[2]) <= info.last);
    const previous = info.rows.get(location);
    consistent(!previous || previous === kind);
    info.rows.set(location, kind);
    return info;
  }
  function record(path, missingCell = false) {
    consistent(!cells.has(path));
    cells.add(path);
    const dot = path.lastIndexOf(".");
    const location = path.slice(0, dot);
    const key = path.slice(dot + 1);
    const source = paths.get(location);
    if (source) {
      if (key === "institution") consistent(!missingCell);
      consistent(source.fields.includes(key) && (!source.row || source.row[key] === null));
    } else if (tabs.has(location)) {
      consistent(tabs.get(location)?.[key] === null && (DETAIL_FIELDS.includes(key) || (missingCell && key === "updatedAt")));
    } else {
      const time = key === "updatedAt";
      const info = historyIssue(location, key === "date" ? "date" : time ? "time" : "value");
      if (key === "date") {
        requireValid(missingCell);
        info.missingDates++;
      } else if (time) {
        consistent(missingCell && unique.has(JSON.stringify(["INVALID_HISTORY_TIME", location])));
      } else requireValid((info.first === 2 ? ACCOUNT_FIELDS : HISTORY_FIELDS).includes(key));
    }
  }
  for (const item of warnings) {
    checkWarning(item, period, tabs, historyTabs);
    const { code, path, tabName } = item;
    codes.add(code);
    // 계산 경고는 탭명과 내부 경로가 우연히 같을 수 있어 순서와 개수까지 별도 대조한다.
    if (DERIVED_CODES.has(code)) continue;
    const key = JSON.stringify([code, path ?? tabName, ...(item.date ? [item.date] : [])]);
    consistent(!unique.has(key));
    unique.add(key);
    if (code === "INVALID_CELL") record(path);
    if (code === "UNCONFIRMED_QUANTITY") consistent(unconfirmed.delete(path));
    if (code === "INVALID_HISTORY_TIME") historyIssue(path, "time");
    if (code === "INVALID_DATES") historyTabs.get(tabName).invalid = item.count;
    if (code === "HISTORY_CONFLICT") {
      const info = historyTabs.get(tabName);
      consistent(!info.dates.has(item.date));
      info.conflicts++;
    }
    if (["INVALID_TAB", "TAB_COLLISION", "INVALID_HOLDING_HEADER"].includes(code)) {
      consistent(!unavailable.has(tabName));
      unavailable.add(tabName);
      const reserved = !tabName || /^(summary|daily_summary)$/i.test(tabName);
      if (reserved) consistent(code === "INVALID_TAB");
      // 정수 셀만으로 구성된 탭은 조회하지 않는다.
      if (code === "INVALID_TAB" && !reserved) {
        consistent(Number.isSafeInteger(Number(tabName)) && String(Number(tabName)) === tabName);
      }
      if (code === "INVALID_HOLDING_HEADER") consistent(tabCounts.get(tabName.toLowerCase()) === 1);
    }
  }
  consistent(!unconfirmed.size);
  consistent(!(codes.has("INVALID_DAILY_HEADER") && codes.has("ARCHIVED_DAILY_OUT_OF_SYNC")));
  for (const item of missing) {
    shape(item, ["path", "reason"]);
    requireValid(["missing", "empty"].includes(item.reason));
    reasons.add(item.reason);
    record(label(item.path, 256, true), true);
  }
  // 유효 날짜, 충돌당 두 행, 탈락한 행은 같은 원본 행을 공유할 수 없다.
  for (const [name, info] of historyTabs) {
    const daily = name === "Daily_Summary";
    const archived = daily && !info.dates.size && report.latestDaily ? 1 : 0;
    const outside = daily && codes.has("ARCHIVED_DAILY_OUT_OF_SYNC") ? 1 : 0;
    if (outside) consistent(info.dates.size > 0);
    consistent(info.invalid >= info.missingDates && info.dates.size + info.conflicts * 2 +
      info.invalid - info.missingDates + info.rows.size + archived + outside <= info.count);
  }
  return { codes, reasons, cells, unavailable };
}

function readAccount(row, consume) {
  shape(row, ["name", "institution", ...ACCOUNT_FIELDS]);
  if (row.name === null) consume("name");
  return {
    name: row.name === null ? null : label(row.name),
    institution: row.institution === null ? null : label(row.institution),
    ...numbers(row, ACCOUNT_FIELDS, consume),
  };
}

function readHolding(row, consume, period, cells) {
  const text = key => {
    if (row[key] !== null) return label(row[key], key === "symbol" ? 48 : 160);
    consume(key);
    return null;
  };
  const name = text("name");
  const symbol = text("symbol");
  const tabName = row.tabName;
  if (tabName === null) consume("tabName");
  requireValid(Number.isFinite(row.quantity) && (row.accountTypeWeightPct === null ||
    Number.isFinite(row.accountTypeWeightPct)), "INVALID_FIELD_TYPE");
  requireValid(row.quantity > 0);
  const item = { name, symbol, ...numbers(row, HOLDING_FIELDS, consume), accountTypeWeightPct: row.accountTypeWeightPct };
  const detail = row.detail;
  if (detail === null) return { ...item, detail: null };
  requireValid(tabName !== null && detail.status === "보유 중");
  return {
    ...item,
    detail: {
      updatedAt: detail.updatedAt === null ? null : timestamp(detail.updatedAt),
      status: "보유 중",
      ...numbers(detail, DETAIL_FIELDS, key => consistent(cells.has(tabName + "." + key))),
      history: history(detail.history, HISTORY_FIELDS, period),
    },
  };
}

// 원본 행이 없어도 다시 판정할 수 있는 경고는 코드·위치·허용 오차까지 대조한다.
function checkDerived(report, summary, latest, daily, codes, unavailable) {
  const { issues, holdings, accounts, syncedAt } = summary;
  const totals = aggregate(summary);
  shape(report.totals, Object.keys(totals));
  // JSON 직렬화에서는 반올림으로 생긴 -0도 0이 된다.
  for (const [key, value] of Object.entries(totals)) {
    consistent((value === null || Number.isFinite(value)) && value === report.totals[key]);
  }
  requireValid(codes.has("ACCOUNT_NOT_FOUND") === !accounts.length);
  if (codes.has("INVALID_DAILY_HEADER")) requireValid(latest === null);
  else checkDaily(daily, latest, summary, totals);

  const seen = new Set();
  for (const [i, item] of holdings.entries()) {
    const { tabName } = report.holdings[i];
    consistent(percent(item.marketValue, totals.totalValue) === item.accountTypeWeightPct);
    consistent((item.detail === null) === unavailable.has(tabName));
    if (!item.detail) continue;
    const key = tabName.toLowerCase();
    requireValid(!seen.has(key) && !["summary", "daily_summary"].includes(key));
    seen.add(key);
    if (item.detail.updatedAt !== syncedAt) issues.warnings.push({ code: "HOLDING_OUT_OF_SYNC", tabName });
    for (const field of DETAIL_FIELDS) compare(issues, tabName + "." + field, item.detail[field], item[field]);
    checkLatest(item.detail.history, summary, item, HISTORY_FIELDS, tabName);
  }
  const derived = report.warnings.filter(w => DERIVED_CODES.has(w.code));
  consistent(isDeepStrictEqual(issues.warnings, derived));
  return totals;
}

function validateReport(report, account, childExitCode, verifyOnly, started) {
  const review = childExitCode === 2;
  shape(report, ["account", "queriedAt", "syncedAt", "asOfDate", "period", "accounts", "totals", "holdings",
    "dailyHistory", "latestDaily", "sourceRows", "semantics", "integrity", "warnings", "missing"]);
  requireValid(typeof report.account === "string", "INVALID_FIELD_TYPE");
  requireValid(report.account === account, "ACCOUNT_MISMATCH");
  requireValid(isDeepStrictEqual(report.semantics, SEMANTICS));
  const queriedAt = timestamp(report.queriedAt, true);
  const syncedAt = timestamp(report.syncedAt);
  const asOfDate = date(report.asOfDate);
  const period = historyPeriod(asOfDate);
  consistent(asOfDate === syncedAt.slice(0, 10) && isDeepStrictEqual(report.period, period));
  const integrity = report.integrity;
  shape(integrity, ["status", "atomicityGuaranteed", "summaryUnchanged", "syncedAtAfter"]);
  requireValid(integrity.status === (review ? "needs_review" : "checks_passed"), "EXIT_STATUS_MISMATCH");
  array(report.accounts);
  array(report.holdings);
  for (const row of report.holdings) {
    shape(row, ["name", "symbol", "tabName", ...HOLDING_FIELDS, "accountTypeWeightPct", "detail"]);
    if (row.detail !== null) shape(row.detail, ["updatedAt", "status", "history", ...DETAIL_FIELDS]);
  }
  const { codes, reasons, cells, unavailable } = diagnostics(report, period, review);
  consistent(integrity.atomicityGuaranteed === false && integrity.summaryUnchanged === !codes.has("SUMMARY_CHANGED") &&
    codes.has("FUTURE_SYNC") === (syncedAt > queriedAt));
  if (integrity.syncedAtAfter !== null) timestamp(integrity.syncedAtAfter);
  if (integrity.summaryUnchanged) consistent(integrity.syncedAtAfter === syncedAt);

  const consume = index => key => consistent(cells.has("Summary[" + index + "]." + key));
  const accounts = report.accounts.map((row, i) => readAccount(row, consume(report.sourceRows.accounts[i])));
  const holdings = report.holdings.map((row, i) =>
    readHolding(row, consume(report.sourceRows.holdings[i]), period, cells));
  const dailyHistory = history(report.dailyHistory, ACCOUNT_FIELDS, period);
  const latestDaily = report.latestDaily === null ? null : historyRow(report.latestDaily, ACCOUNT_FIELDS);
  if (dailyHistory.length) consistent(isDeepStrictEqual(latestDaily, dailyHistory.at(-1)));
  else consistent(review && (!latestDaily || latestDaily.date < period.from));
  const summary = { syncedAt, accounts, holdings, issues: { warnings: [] } };
  const totals = checkDerived(report, summary, latestDaily, dailyHistory, codes, unavailable);
  const verification = {
    contractPassed: true, integrityStatus: integrity.status, atomicityGuaranteed: false,
    warningCount: report.warnings.length, missingCount: report.missing.length,
    elapsedMs: Math.floor(performance.now() - started),
  };
  if (review) return result("NEEDS_REVIEW", account, childExitCode, {
    verification, warningCodes: [...codes], missingReasons: [...reasons],
  });
  if (verifyOnly) return result("SUCCESS", account, childExitCode, { verification });
  return result("SUCCESS", account, childExitCode, { verification, data: {
    queriedAt, syncedAt, asOfDate, period, accounts, totals, holdings, dailyHistory, latestDaily,
    semantics: { ...SEMANTICS },
    integrity: { status: "checks_passed", atomicityGuaranteed: false, summaryUnchanged: true, syncedAtAfter: syncedAt },
  } });
}

function readError(account, line) {
  const match = /^\[([A-Z_]+)(?: HTTP ([45]\d\d))?\] (.+)$/.exec(line);
  requireValid(match && Object.hasOwn(MESSAGES, match[1]) && MESSAGES[match[1]] === match[3], "UNEXPECTED_STDERR");
  const code = match[1];
  const httpStatus = match[2] ? Number(match[2]) : null;
  requireValid(possibleDiagnostic(code, httpStatus), "UNEXPECTED_STDERR");
  const diagnostic = { code, httpStatus, message: MESSAGES[code] };
  // HTTP 응답이 없다는 사실만으로 Sandbox 차단을 추론하지 않는다.
  if (code === "NETWORK") {
    diagnostic.network = httpStatus === null ? "NO_HTTP" : httpStatus === 408 ? "HTTP_408" : "OTHER_HTTP";
  }
  return result("READ_ERROR", account, 1, { diagnostic });
}

// JSON.parse가 중복 키를 마지막 값으로 덮어쓰므로 문자열 밖의 구분자 수와 대조한다.
function parseReport(json) {
  requireValid(json.startsWith("{") && json.endsWith("}"), "INVALID_JSON");
  let members = 0;
  let report;
  try {
    report = JSON.parse(json, (_, value) => {
      if (value && typeof value === "object" && !Array.isArray(value)) members += Object.keys(value).length;
      return value;
    });
  } catch {
    throw new ContractError("INVALID_JSON");
  }
  let quoted = false;
  for (let i = 0; i < json.length; i++) {
    if (quoted && json[i] === "\\") i++;
    else if (json[i] === '"') quoted = !quoted;
    else if (!quoted && json[i] === ":") members--;
  }
  requireValid(members === 0, "DUPLICATE_JSON_KEY");
  return report;
}

/** 하위 프로세스의 바이트열만 받는다. 원문과 예외는 계약 경계를 넘지 않는다. */
export function validateChildOutput(input, started = performance.now()) {
  let account = null;
  let childExitCode = null;
  try {
    account = input.account;
    const { verifyOnly = false, code, signal = null, stdout, stderr } = input;
    requireValid(signal === null, "CHILD_SIGNALED");
    childExitCode = code;
    requireValid(["ISA", "DC"].includes(account) && typeof verifyOnly === "boolean", "INVALID_ARGUMENTS");
    requireValid([0, 1, 2].includes(code), "EXIT_STATUS_MISMATCH");
    requireValid(Buffer.isBuffer(stdout) && Buffer.isBuffer(stderr), "INVALID_FIELD_TYPE");
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    let out, err;
    try {
      out = decoder.decode(stdout);
      err = decoder.decode(stderr).replace(/\r?\n$/, "");
    } catch {
      throw new ContractError("INVALID_UTF8");
    }
    if (code === 1) {
      requireValid(!out, "EXIT_STATUS_MISMATCH");
      requireValid(!/[\r\n]/.test(err), "UNEXPECTED_STDERR");
      return readError(account, err);
    }
    requireValid(code === 0 ? stderr.length === 0 : err === REVIEW_MESSAGE, "UNEXPECTED_STDERR");
    return validateReport(parseReport(out.replace(/\r?\n$/, "")), account, code, verifyOnly, started);
  } catch (error) {
    return validationError(error instanceof ContractError ? error.code : "INTERNAL_ERROR", account, childExitCode);
  }
}
