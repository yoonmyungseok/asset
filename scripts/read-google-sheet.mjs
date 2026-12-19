import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildReport, parseSummary, SheetFormatError, HISTORY_DAYS,
} from "./account-sheet-data.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SUMMARY = "'Summary'!A:L";
// 두 Skill이 지정한 계좌_일별현황만 허용한다. 건강 설정이나 DB로 대체하지 않는다.
const ALLOWED_ID = "1bYCFh99ekl23gYfFYtNn_j80GPoYQ9sR3Lterb51GTQ";
const HELP = {
  usage: ["--account ISA", "--account DC", "--help"].map(arg => `node scripts/read-google-sheet.mjs ${arg}`),
  source: "계좌_일별현황 전용. GOOGLE_ASSET_SPREADSHEET_ID가 없으면 data/asset-sheets-config.json의 spreadsheetId를 확인합니다.",
  credentials: "GOOGLE_APPLICATION_CREDENTIALS 또는 프로젝트 루트의 google-service-account.json",
  history: `Summary 동기화일 포함 최근 ${HISTORY_DAYS}일(KST), 날짜별 마지막 유효 기록`,
  output: "표준 출력은 JSON입니다. 조회 실패 시 표준 오류에 오류 유형과 확인 가능한 HTTP 상태 코드, 고정 안내문을 표시합니다. 정합성 경고 시 warnings와 missing을 확인하세요.",
  aggregation: "accounts는 개별 계좌, totals와 dailyHistory 및 종목 비중은 요청한 계좌 유형 기준입니다.",
  exitCodes: { 0: "검사 통과 또는 도움말", 1: "인자·설정·조회·구조 오류", 2: "정합성 확인 필요" },
};

export const REVIEW_MESSAGE = "정합성 확인이 필요합니다. JSON의 warnings와 missing을 확인하세요.";
export const MESSAGES = Object.freeze({
  TARGET_CONFIG: "자산 시트 설정과 계좌_일별현황 문서 ID를 확인하세요.",
  CREDENTIAL_FILE: "서비스 계정 파일 경로와 읽기 권한을 확인하세요.",
  CREDENTIAL_JSON: "서비스 계정 파일의 JSON 형식을 확인하세요.",
  CREDENTIAL_FIELDS: "client_email과 private_key는 비어 있지 않은 문자열이어야 합니다.",
  OAUTH: "서비스 계정과 서명 키 등 OAuth 인증 설정을 확인하세요.",
  SHEETS_PERMISSION: "서비스 계정의 문서 읽기 권한과 Sheets API 사용 설정을 확인하세요.",
  DOCUMENT_RANGE: "대상 문서와 탭 이름, 조회 범위를 확인하세요.",
  RATE_LIMIT: "API 호출 한도를 확인하고 잠시 후 다시 시도하세요.",
  NETWORK: "네트워크 연결과 요청 시간 초과 여부를 확인하세요.",
  GOOGLE_SERVER: "Google API 서버 오류입니다. 잠시 후 다시 시도하세요.",
  RESPONSE_FORMAT: "시트 응답 구조와 Summary 헤더 및 동기화 시각을 확인하세요.",
  UNKNOWN: "분류되지 않은 오류로 시트 조회에 실패했습니다.",
});

class CliError extends Error {
  constructor(type) {
    super();
    this.type = type;
  }
}

const NETWORK_CODES = new Set([
  "ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ECONNREFUSED", "ECONNABORTED", "EPIPE",
  "ENETUNREACH", "EHOSTUNREACH", "ETIMEDOUT", "ESOCKETTIMEDOUT", "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "ABORT_ERR", "ERR_NETWORK",
]);
const QUOTA_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "dailyLimitExceeded"]);
const OAUTH_ERRORS = new Set([
  "invalid_grant", "invalid_client", "unauthorized_client", "invalid_scope", "access_denied",
  "invalid_request", "unsupported_grant_type",
]);

function errorType(error, status) {
  if (error instanceof CliError) return error.type;
  if (error instanceof SheetFormatError) return "RESPONSE_FORMAT";
  const apiError = error?.response?.data?.error;
  // 일부 할당량 오류는 접근 권한 오류와 같은 403을 반환한다.
  const quotaDenied = status === 403 && Array.isArray(apiError?.errors) &&
    apiError.errors.some(item => QUOTA_REASONS.has(item?.reason));
  if (status === 429 || apiError?.status === "RESOURCE_EXHAUSTED" || quotaDenied) return "RATE_LIMIT";
  if (status >= 500) return "GOOGLE_SERVER";
  if (status === 408 || NETWORK_CODES.has(error?.code) || NETWORK_CODES.has(error?.cause?.code) ||
      ["AbortError", "TimeoutError"].includes(error?.name)) return "NETWORK";
  // 토큰 발급 거부와 잘못된 시트 범위는 모두 400일 수 있다.
  if (status === 401 || OAUTH_ERRORS.has(apiError) || OAUTH_ERRORS.has(error?.code) ||
      ["ERR_OSSL_UNSUPPORTED", "ERR_OSSL_PEM_NO_START_LINE"].includes(error?.code)) return "OAUTH";
  if (status === 403) return "SHEETS_PERMISSION";
  if (status === 400 || status === 404) return "DOCUMENT_RANGE";
  return "UNKNOWN";
}

// 원본 예외 없이 분류기의 우선순위를 재사용한다. 외부 오류는 HTTP 외의
// 단서(할당량 상태, 네트워크 코드, OAuth 코드)로도 분류될 수 있다.
export function possibleDiagnostic(type, status) {
  if (!Object.hasOwn(MESSAGES, type)) return false;
  if (status === null && ["TARGET_CONFIG", "CREDENTIAL_FILE", "CREDENTIAL_JSON",
    "CREDENTIAL_FIELDS", "RESPONSE_FORMAT"].includes(type)) return true;
  return [{}, { code: "ENOTFOUND" }, { code: "invalid_grant" },
    { response: { data: { error: { status: "RESOURCE_EXHAUSTED" } } } },
  ].some(error => errorType(error, status) === type);
}

function diagnostic(error) {
  // 외부 예외의 문자열·헤더·본문은 출력하지 않고 상태 코드도 범위를 제한한다.
  const code = error?.response?.status ?? error?.status ?? error?.code;
  const status = Number.isInteger(code) && code >= 400 && code <= 599 ? code : undefined;
  const type = errorType(error, status);
  const http = status ? ` HTTP ${status}` : "";
  return `[${type}${http}] ${MESSAGES[type]}`;
}

const readText = path => readFileSync(path, "utf8");

// 허용 문서 ID 자체를 다른 모듈에 공개하지 않는다.
export function containsTargetId(text) {
  return text.includes(ALLOWED_ID);
}

export function verifyTarget(env, read = readText) {
  let id = env.GOOGLE_ASSET_SPREADSHEET_ID?.trim();
  if (!id) {
    const config = JSON.parse(read(resolve(ROOT, "data/asset-sheets-config.json")));
    id = config.spreadsheetId?.trim();
  }
  if (id !== ALLOWED_ID) throw new Error();
}

function readCredentials(env, read) {
  const path = env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  let raw;
  try {
    raw = read(path ? resolve(path) : resolve(ROOT, "google-service-account.json"));
  } catch {
    throw new CliError("CREDENTIAL_FILE");
  }
  let credentials;
  try {
    credentials = JSON.parse(raw);
  } catch {
    throw new CliError("CREDENTIAL_JSON");
  }
  const { client_email: email, private_key: key } = credentials ?? {};
  if (typeof email !== "string" || !email.trim() || typeof key !== "string") {
    throw new CliError("CREDENTIAL_FIELDS");
  }
  const normalized = key.replaceAll("\\r\\n", "\n").replaceAll("\\n", "\n").replace(/\r\n?/g, "\n");
  if (!normalized.trim()) throw new CliError("CREDENTIAL_FIELDS");
  return { email: email.trim(), key: normalized };
}

// JWT.authorize()는 원본 오류 필드를 버리고 expires_in을 숫자로 강제 변환한다.
// 이 인스턴스의 최초 발급 중에만 원본 응답도 검사한다.
async function authorizeOnce(auth) {
  const check = {
    resolved(response) {
      const data = response.data;
      if (response.status !== 200 || !data || typeof data !== "object" || Array.isArray(data) ||
          "error" in data || "error_description" in data ||
          (data.token_type !== undefined && (typeof data.token_type !== "string" || !/^Bearer$/i.test(data.token_type))) ||
          !Number.isFinite(data.expires_in) || data.expires_in <= 0) throw new CliError("OAUTH");
      return response;
    },
  };
  const responses = auth.transporter.interceptors.response;
  responses.add(check);
  try {
    const token = await auth.authorize();
    if (typeof token?.access_token !== "string" || !/^[A-Za-z0-9._~+/-]+=*$/.test(token.access_token) ||
        !Number.isFinite(token.expiry_date) || !Number.isFinite(new Date(token.expiry_date).getTime())) {
      throw new CliError("OAUTH");
    }
    return { authorization: "Bearer " + token.access_token, expiresAt: token.expiry_date };
  } finally {
    responses.delete(check);
  }
}

// keyFile만 전달하면 이 버전에서 발급자(iss)가 누락되므로 이메일과 키를 직접 지정한다.
export function createReader(google, env, read = readText) {
  const { email, key } = readCredentials(env, read);
  const auth = new google.auth.JWT({
    email, key,
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
    // 토큰 POST는 별도 retryConfig를 병합하므로 retry 플래그만으로는 부족하다.
    transporterOptions: { retry: false, retryConfig: { retry: 0 }, redirect: "error" },
    // 인증 헤더와 응답 본문을 기록하는 SDK 기본 인터셉터를 이 인스턴스에서만 끈다.
    useAuthRequestParameters: false,
  });
  // Sheets SDK의 request에는 JWT 대신 같은 Gaxios 전송기만 연결한다.
  // OAuth2Client의 선제 갱신과 401/403 재전송 경로에 진입하지 않는다.
  const { values } = google.sheets({ version: "v4", auth: auth.transporter }).spreadsheets;
  let pendingToken;
  return async (ranges) => {
    pendingToken ??= authorizeOnce(auth);
    const { authorization, expiresAt } = await pendingToken;
    if (expiresAt <= Date.now()) throw new CliError("OAUTH");
    const response = await values.batchGet({
      spreadsheetId: ALLOWED_ID, ranges, majorDimension: "ROWS",
      valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "SERIAL_NUMBER",
    }, { headers: { authorization }, retry: false, retryConfig: { retry: 0 } });
    const data = response?.data;
    if ((data?.spreadsheetId != null && data.spreadsheetId !== ALLOWED_ID) ||
        !Array.isArray(data?.valueRanges) || data.valueRanges.length !== ranges.length) {
      throw new CliError("RESPONSE_FORMAT");
    }
    return data.valueRanges.map(range => {
      if (!range || typeof range !== "object" || Array.isArray(range)) {
        throw new CliError("RESPONSE_FORMAT");
      }
      const rows = range.values ?? [];
      if (!Array.isArray(rows) || !rows.every(Array.isArray)) throw new CliError("RESPONSE_FORMAT");
      return rows;
    });
  };
}

async function openReader() {
  try {
    verifyTarget(process.env);
  } catch {
    throw new CliError("TARGET_CONFIG");
  }
  const { google } = await import("googleapis");
  return createReader(google, process.env);
}

export async function readPortfolio(account, read) {
  const [initial] = await read([SUMMARY]);
  // 같은 응답 객체를 재사용하는 조회 구현에서도 최초 스냅샷을 보존한다.
  const before = structuredClone(initial);
  const summary = parseSummary(before, account);
  // 헤더 전체와 요청 유형의 이력 열만 읽는다. 날짜 순서가 보장되지 않는다.
  const columns = account === "ISA" ? "B2:F" : "G2:K";
  const [header, dates, amounts, updates] = await read([
    "'Daily_Summary'!A1:P1", "'Daily_Summary'!A2:A",
    `'Daily_Summary'!${columns}`, "'Daily_Summary'!P2:P",
  ]);
  const length = Math.max(dates.length, amounts.length, updates.length);
  const daily = Array.from({ length }, (_, i) => ({
    date: dates[i]?.[0], values: amounts[i] ?? [], updatedAt: updates[i]?.[0],
  }));

  const details = new Map();
  // 긴 탭명이 많은 경우에도 GET URL이 지나치게 길어지지 않도록 나눈다.
  for (let i = 0; i < summary.tabs.length; i += 10) {
    const names = summary.tabs.slice(i, i + 10);
    const sheets = await read(names.map(name => `'${name.replaceAll("'", "''")}'!A:F`));
    names.forEach((name, index) => details.set(name, sheets[index]));
  }
  const [after] = await read([SUMMARY]);
  return buildReport(summary, header[0], daily, details, before, after, new Date());
}

export async function runCli(args, open = openReader, out = console.log, err = console.error) {
  if (args.length === 1 && args[0] === "--help") {
    out(JSON.stringify(HELP));
    return 0;
  }
  if (args.length !== 2 || args[0] !== "--account" || !["ISA", "DC"].includes(args[1])) {
    err("계좌 인자를 확인하세요. --account ISA, --account DC 또는 --help");
    return 1;
  }
  try {
    const read = await open();
    const report = await readPortfolio(args[1], read);
    out(JSON.stringify(report));
    if (report.integrity.status !== "checks_passed") {
      err(REVIEW_MESSAGE);
      return 2;
    }
    return 0;
  } catch (error) {
    err(diagnostic(error));
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runCli(process.argv.slice(2));
}
