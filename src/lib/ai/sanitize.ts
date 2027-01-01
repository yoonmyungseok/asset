/**
 * 3중 비식별 파이프라인 (Phase G1-2).
 *
 * 1) 화이트리스트 DTO + 자동 별칭(Alias) 치환
 * 2) 금지 키·정규식 패턴(주민번호·계좌/카드번호·인증키/토큰) 스캔
 * 3) 국내 금융사 사전·DB 등록 식별자(기관명/계좌명/카드명/부채명/끝4자리)·실명(AI_REDACT_NAMES) 스캔
 *
 * 위반이 하나라도 검출되면 외부 전송 전에 SanitizeViolationError로 즉시 차단한다(Fail-Closed).
 */
import { INSTITUTION_GROUPS } from "@/lib/data/institutions";

/** 전송 페이로드 어디에도 등장해서는 안 되는 금지 객체 키 (소문자 기준). */
const FORBIDDEN_KEYS = new Set([
  "institution",
  "last_four",
  "merchant",
  "memo",
  "notes",
  "metadata_json",
  "account_number",
  "account_no",
  "card_number",
  "resident_number",
  "rrn",
  "password",
  "passwd",
  "secret",
  "api_key",
  "apikey",
  "access_token",
  "refresh_token",
  "private_key",
  "client_email",
  "subscription_names",
]);

/** 금액/수치 문자열로 허용되는 순수 숫자 패턴 (계좌번호 오탐 방지용). */
const NUMERIC_AMOUNT_KEY_PATTERN =
  /(?:_value|_balance|_amount|_total|_assets|_liabilities|_expense|_income|_cashflow|_basis|_loss|_spent|_budget|_overrun|_delta|_allocated|_remaining|_salary|_deduction|_saving|_so_far|_avg_3m|_current|^deficit$|^surplus$|^net_worth$|^budget$|^spent$|^overrun$|^current$|^avg_3m$|^delta$|^amount$|^remaining$)/i;

/** 종목코드/종목명 허용 경로 (ETF 브랜드 접두와 계좌 금융사명 구분용). */
const HOLDING_NAME_PATH_PATTERN = /\.holdings\[\d+\]\.(?:name|symbol)$/;

/** 주민등록번호 패턴: YYMMDD-[1-4]XXXXXX 또는 하이픈 없는 13자리 유효 생년월일+성별코드 */
const RRN_HYPHEN_PATTERN = /(?:^|[^\d])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\s*-\s*[1-4]\d{6}(?:$|[^\d])/;
const RRN_COMPACT_PATTERN = /(?:^|[^\d])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[1-4]\d{6}(?:$|[^\d])/;

/** 하이픈 포함 계좌번호·카드번호 패턴 (예: 110-123-456789, 1234-5678-9012-3456) */
const HYPHEN_ACCOUNT_OR_CARD_PATTERN =
  /(?:^|[^\d])(?:\d{4}-\d{4}-\d{4}-\d{4}|\d{2,6}-\d{2,6}-\d{4,8}(?:-\d{1,4})?)(?:$|[^\d])/;

/** 비금액 텍스트 필드에서 연속 숫자 10자리 이상(계좌·카드·전화번호 형태) 검출 */
const LONG_DIGIT_SEQUENCE_PATTERN = /(?:^|[^\d])\d{10,}(?:$|[^\d])/;

/** 금액 필드라도 0으로 시작하는 10자리 이상 숫자는 계좌번호로 간주 */
const LEADING_ZERO_ACCOUNT_PATTERN = /^0\d{9,}$/;

/** API 키·인증 토큰·PEM 개인키 패턴 */
const SECRET_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "Google API Key", regex: /AIza[0-9A-Za-z\-_]{20,}/ },
  { label: "PEM Private Key", regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { label: "Bearer Token", regex: /\bBearer\s+[A-Za-z0-9\-._~+/]{16,}=*/i },
  { label: "API Secret Key", regex: /\b(?:sk|ghp|gho|xoxb|xoxp)-[A-Za-z0-9\-_]{16,}/ },
  { label: "JWT", regex: /\beyJ[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}/ },
];

/** `institutions.ts` 기반 기본 금지 금융사명 사전 */
export const DEFAULT_FORBIDDEN_INSTITUTIONS: readonly string[] = Object.freeze(
  Array.from(
    new Set(
      INSTITUTION_GROUPS.flatMap((group) => group.institutions)
        .map((name) => name.trim())
        .filter((name) => name.length >= 2),
    ),
  ),
);

export type SanitizeViolation = {
  code:
    | "FORBIDDEN_KEY"
    | "RRN_DETECTED"
    | "ACCOUNT_OR_CARD_NUMBER_DETECTED"
    | "SECRET_OR_TOKEN_DETECTED"
    | "INSTITUTION_DETECTED"
    | "SENSITIVE_NAME_DETECTED"
    | "CARD_LAST_FOUR_DETECTED"
    | "REAL_NAME_DETECTED";
  path: string;
  detail: string;
};

/**
 * 비식별 차단 오류.
 * 민감정보 원문 자체를 오류 메시지에 그대로 노출하지 않도록 경로와 규칙 코드만 기록한다.
 */
export class SanitizeViolationError extends Error {
  readonly violations: SanitizeViolation[];

  constructor(violations: SanitizeViolation[]) {
    const summary = violations
      .slice(0, 5)
      .map((v) => `${v.code}@${v.path}`)
      .join(", ");
    super(`비식별 보안 가드 위반으로 전송이 차단되었습니다 (${violations.length}건: ${summary})`);
    this.name = "SanitizeViolationError";
    this.violations = violations;
  }
}

export type SanitizeGuardContext = {
  /** DB에 실제 등록된 금융사명 목록 */
  dbInstitutions?: string[];
  /** DB에 실제 등록된 계좌명 목록 */
  dbAccountNames?: string[];
  /** DB에 실제 등록된 카드명 목록 */
  dbCardNames?: string[];
  /** DB에 실제 등록된 부채명 목록 */
  dbLiabilityNames?: string[];
  /** DB에 실제 등록된 카드 끝 4자리 목록 */
  dbCardLastFours?: string[];
  /** 실명 등 사용자 지정 금지어 (미지정 시 환경변수 AI_REDACT_NAMES 사용) */
  redactNames?: string[];
  /** 런타임 환경의 비밀값 (지정 시 평문 포함 여부 추가 차단) */
  runtimeSecrets?: string[];
};

/** 환경변수 AI_REDACT_NAMES(쉼표 구분)에서 금지 실명 목록을 읽는다. */
export function readRedactNamesFromEnv(raw: string | undefined = process.env.AI_REDACT_NAMES): string[] {
  if (!raw) {
    return [];
  }
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length >= 2);
}

/** 계좌·카드·부채 별칭 생성기 (유형별 1부터 순번 부여). */
export function createAliasMap<T extends { id: number }>(
  items: T[],
  getPrefix: (item: T) => string,
): Map<number, string> {
  const counters = new Map<string, number>();
  const aliases = new Map<number, string>();
  for (const item of items) {
    const prefix = getPrefix(item).trim() || "ITEM";
    const next = (counters.get(prefix) ?? 0) + 1;
    counters.set(prefix, next);
    aliases.set(item.id, `${prefix} #${next}`);
  }
  return aliases;
}

/** 날짜 문자열(YYYY-MM-DD 등)이나 Date에서 연월(YYYY-MM)만 정제해 추출한다. */
export function toYearMonth(value: Date | string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return null;
    }
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, "0");
    return `${y}-${m}`;
  }
  const match = /^(\d{4})-(\d{2})/.exec(value.trim());
  return match ? `${match[1]}-${match[2]}` : null;
}

/** 카드 유형 코드를 한국어 별칭 접두사로 변환한다. */
export function cardTypeAliasPrefix(cardType: string): string {
  switch (cardType.toLowerCase()) {
    case "credit":
      return "신용카드";
    case "debit":
    case "check":
      return "체크카드";
    case "prepaid":
      return "선불카드";
    default:
      return "카드";
  }
}

/** 부채 유형 코드를 한국어 별칭 접두사로 변환한다. */
export function liabilityTypeAliasPrefix(liabilityType: string): string {
  switch (liabilityType.toLowerCase()) {
    case "credit_card":
      return "신용카드 부채";
    case "loan":
    case "mortgage":
      return "대출";
    case "installment":
      return "할부";
    default:
      return "부채";
  }
}

/** 시스템 코드·표준 별칭 접두사와 정확히 일치해 오탐을 유발할 수 있는 일반어 */
const GENERIC_SYSTEM_TERMS = new Set([
  "isa",
  "irp",
  "dc_pension",
  "pension_savings",
  "productive_isa",
  "checking",
  "savings",
  "deposit",
  "brokerage",
  "crypto_exchange",
  "cash",
  "investment",
  "stock",
  "bond",
  "bond_mixed",
  "crypto",
  "credit",
  "debit",
  "check",
  "prepaid",
  "loan",
  "mortgage",
  "installment",
  "credit_card",
  "신용카드",
  "체크카드",
  "선불카드",
  "카드",
  "신용카드 부채",
  "대출",
  "할부",
  "부채",
]);

function normalizeTerms(terms: Iterable<string | null | undefined>, minLength = 2): string[] {
  const unique = new Set<string>();
  for (const term of terms) {
    if (typeof term !== "string") {
      continue;
    }
    const trimmed = term.trim();
    if (trimmed.length >= minLength) {
      unique.add(trimmed.toLowerCase());
    }
  }
  return Array.from(unique);
}

function normalizeSensitiveNames(terms: Iterable<string | null | undefined>): string[] {
  return normalizeTerms(terms, 2).filter((term) => !GENERIC_SYSTEM_TERMS.has(term));
}

function containsTerm(haystackLower: string, terms: string[]): boolean {
  for (const term of terms) {
    if (haystackLower.includes(term)) {
      return true;
    }
  }
  return false;
}

/**
 * 페이로드 전체를 재귀 검사해 금지 6대 항목 위반 목록을 반환한다.
 * 위반 원문은 반환 객체에 담지 않는다.
 */
export function scanPayloadForViolations(
  payload: unknown,
  context: SanitizeGuardContext = {},
): SanitizeViolation[] {
  const violations: SanitizeViolation[] = [];

  const institutionTerms = normalizeTerms([
    ...DEFAULT_FORBIDDEN_INSTITUTIONS,
    ...(context.dbInstitutions ?? []),
  ]);
  const sensitiveNameTerms = normalizeSensitiveNames([
    ...(context.dbAccountNames ?? []),
    ...(context.dbCardNames ?? []),
    ...(context.dbLiabilityNames ?? []),
  ]);
  const realNameTerms = normalizeTerms(
    context.redactNames ?? readRedactNamesFromEnv(),
    2,
  );
  const cardLastFours = normalizeTerms(context.dbCardLastFours ?? [], 4).filter((v) =>
    /^\d{4}$/.test(v),
  );
  const runtimeSecrets = normalizeTerms(
    [
      ...(context.runtimeSecrets ?? []),
      process.env.GEMINI_API_KEY,
      process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY,
      process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    ],
    8,
  );

  function visit(node: unknown, path: string, currentKey: string): void {
    if (node === null || node === undefined) {
      return;
    }
    if (typeof node === "string") {
      const trimmed = node.trim();
      if (!trimmed) {
        return;
      }
      const lower = trimmed.toLowerCase();
      const isAmountField = NUMERIC_AMOUNT_KEY_PATTERN.test(currentKey);
      const isHoldingNameField = HOLDING_NAME_PATH_PATTERN.test(path);

      // 1. 주민등록번호 패턴
      if (RRN_HYPHEN_PATTERN.test(trimmed) || (!isAmountField && RRN_COMPACT_PATTERN.test(trimmed))) {
        violations.push({
          code: "RRN_DETECTED",
          path,
          detail: "주민등록번호 형식 문자열이 감지되었습니다.",
        });
      }

      // 2. 계좌번호·카드번호 패턴
      if (
        HYPHEN_ACCOUNT_OR_CARD_PATTERN.test(trimmed) ||
        LEADING_ZERO_ACCOUNT_PATTERN.test(trimmed) ||
        (!isAmountField && LONG_DIGIT_SEQUENCE_PATTERN.test(trimmed))
      ) {
        violations.push({
          code: "ACCOUNT_OR_CARD_NUMBER_DETECTED",
          path,
          detail: "계좌번호 또는 카드번호 형식 문자열이 감지되었습니다.",
        });
      }

      // 3. 비밀키·인증 토큰·런타임 비밀값
      for (const secretPattern of SECRET_PATTERNS) {
        if (secretPattern.regex.test(trimmed)) {
          violations.push({
            code: "SECRET_OR_TOKEN_DETECTED",
            path,
            detail: `${secretPattern.label} 형식 문자열이 감지되었습니다.`,
          });
          break;
        }
      }
      if (runtimeSecrets.length > 0 && containsTerm(lower, runtimeSecrets)) {
        violations.push({
          code: "SECRET_OR_TOKEN_DETECTED",
          path,
          detail: "환경변수 비밀값이 페이로드에 포함되었습니다.",
        });
      }

      // 4. 실명 금지어 (전 경로 검사)
      if (realNameTerms.length > 0 && containsTerm(lower, realNameTerms)) {
        violations.push({
          code: "REAL_NAME_DETECTED",
          path,
          detail: "사용자 지정 실명 금지어가 감지되었습니다.",
        });
      }

      // 5. 금융사명 (전 경로 검사 — 풀네임 기관명이므로 ETF 브랜드와 충돌하지 않음)
      if (containsTerm(lower, institutionTerms)) {
        violations.push({
          code: "INSTITUTION_DETECTED",
          path,
          detail: "금융사명이 페이로드에 포함되었습니다.",
        });
      }

      // 6. DB 등록 계좌명·카드명·부채명 (종목코드/종목명 필드는 G0-1 허용으로 오탐 방지)
      if (!isHoldingNameField && sensitiveNameTerms.length > 0 && containsTerm(lower, sensitiveNameTerms)) {
        violations.push({
          code: "SENSITIVE_NAME_DETECTED",
          path,
          detail: "DB 원본 계좌명·카드명·부채명이 별칭으로 치환되지 않았습니다.",
        });
      }

      // 7. 카드 끝 4자리 (비금액·비종목 텍스트 필드에서 독립 토큰으로 등장 시 차단)
      if (!isAmountField && !isHoldingNameField && cardLastFours.length > 0) {
        for (const lastFour of cardLastFours) {
          const boundaryRegex = new RegExp(`(?:^|[^\\d])${lastFour}(?:$|[^\\d])`);
          if (boundaryRegex.test(trimmed)) {
            violations.push({
              code: "CARD_LAST_FOUR_DETECTED",
              path,
              detail: "카드 끝 4자리가 페이로드에 포함되었습니다.",
            });
            break;
          }
        }
      }
      return;
    }

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        visit(node[i], `${path}[${i}]`, currentKey);
      }
      return;
    }

    if (typeof node === "object") {
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        const nextPath = `${path}.${key}`;
        if (FORBIDDEN_KEYS.has(key.toLowerCase())) {
          violations.push({
            code: "FORBIDDEN_KEY",
            path: nextPath,
            detail: `금지된 필드 키(${key})가 포함되었습니다.`,
          });
          continue;
        }
        visit(value, nextPath, key);
      }
    }
  }

  visit(payload, "$", "");
  return violations;
}

/**
 * 페이로드에 비식별 위반이 하나라도 있으면 SanitizeViolationError를 발생시킨다.
 * 외부 LLM 호출 직전에 반드시 호출한다.
 */
export function assertSanitizedPayload<T>(payload: T, context: SanitizeGuardContext = {}): T {
  const violations = scanPayloadForViolations(payload, context);
  if (violations.length > 0) {
    throw new SanitizeViolationError(violations);
  }
  return payload;
}

/** JSON 문자열 기준 대략적 토큰 수 추정 (한글/JSON 혼합 평균 ~3.2자/토큰). */
export function estimatePromptTokens(payload: unknown): number {
  const json = JSON.stringify(payload);
  return Math.ceil(json.length / 3.2);
}
