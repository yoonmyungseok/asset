/**
 * 계좌 유형(`account_types`) 공통 코드·시드 정의.
 * 시드(`prisma/seed.ts`, `src/lib/services/core.ts`)와
 * 절세·한도·드리프트 서비스에서 동일한 계좌 유형 집합을 참조하도록 일원화한다.
 */

export const ISA_ACCOUNT_TYPE_CODE = "ISA" as const;
export const PRODUCTIVE_ISA_ACCOUNT_TYPE_CODE = "PRODUCTIVE_ISA" as const;
export const IRP_ACCOUNT_TYPE_CODE = "IRP" as const;
export const PENSION_SAVINGS_ACCOUNT_TYPE_CODE = "PENSION_SAVINGS" as const;
export const DC_PENSION_ACCOUNT_TYPE_CODE = "DC_PENSION" as const;

/** ISA 계좌 유형 집합 (일반 ISA + 2027 신설 생산적금융 ISA, 조특법 제91조의18·제91조의29). */
export const ISA_ACCOUNT_TYPE_CODES = [
  ISA_ACCOUNT_TYPE_CODE,
  PRODUCTIVE_ISA_ACCOUNT_TYPE_CODE,
] as const;

/** 연금계좌 세액공제 대상 유형 집합 (연금저축 + IRP). */
export const PENSION_TAX_CREDIT_CODES = [
  IRP_ACCOUNT_TYPE_CODE,
  PENSION_SAVINGS_ACCOUNT_TYPE_CODE,
] as const;

/** 퇴직연금 규제(위험자산 70% 한도)·청년 세액공제 우대 대상 계좌 유형 집합 (IRP + DC). */
export const RETIREMENT_PENSION_CODES = [
  IRP_ACCOUNT_TYPE_CODE,
  DC_PENSION_ACCOUNT_TYPE_CODE,
] as const;

export const ACCOUNT_TYPE_SEEDS = [
  {
    code: ISA_ACCOUNT_TYPE_CODE,
    name: "ISA",
    category: "investment",
    supports_holdings: true,
    supports_contribution_limit: true,
    sort_order: 1,
  },
  // 2027-01-01 시행 생산적금융 ISA (조특법 제91조의29, 기존 일반 ISA와 중복 가입·별도 한도)
  {
    code: PRODUCTIVE_ISA_ACCOUNT_TYPE_CODE,
    name: "생산적금융 ISA",
    category: "investment",
    supports_holdings: true,
    supports_contribution_limit: true,
    sort_order: 2,
  },
  {
    code: IRP_ACCOUNT_TYPE_CODE,
    name: "IRP",
    category: "pension",
    supports_holdings: true,
    supports_contribution_limit: true,
    sort_order: 3,
  },
  {
    code: PENSION_SAVINGS_ACCOUNT_TYPE_CODE,
    name: "연금저축",
    category: "pension",
    supports_holdings: true,
    supports_contribution_limit: true,
    sort_order: 4,
  },
  {
    code: DC_PENSION_ACCOUNT_TYPE_CODE,
    name: "DC퇴직연금",
    category: "pension",
    supports_holdings: true,
    supports_contribution_limit: false,
    sort_order: 5,
  },
  {
    code: "BROKERAGE",
    name: "일반증권",
    category: "investment",
    supports_holdings: true,
    supports_contribution_limit: false,
    sort_order: 6,
  },
  // 거래소는 투자 계좌로 집계하되 별도 유형으로 구분한다.
  {
    code: "CRYPTO_EXCHANGE",
    name: "암호화폐 거래소",
    category: "investment",
    supports_holdings: true,
    supports_contribution_limit: false,
    sort_order: 6,
  },
  {
    code: "SAVINGS",
    name: "적금",
    category: "deposit",
    supports_holdings: false,
    supports_contribution_limit: false,
    sort_order: 7,
  },
  {
    code: "DEPOSIT",
    name: "예금",
    category: "deposit",
    supports_holdings: false,
    supports_contribution_limit: false,
    sort_order: 8,
  },
  {
    code: "CHECKING",
    name: "입출금",
    category: "cash",
    supports_holdings: false,
    supports_contribution_limit: false,
    sort_order: 9,
  },
] as const;

export function isIsaAccountType(code: string | null | undefined): boolean {
  return (
    code != null &&
    (ISA_ACCOUNT_TYPE_CODES as readonly string[]).includes(code)
  );
}

export function isPensionTaxCreditAccountType(
  code: string | null | undefined,
): boolean {
  return (
    code != null &&
    (PENSION_TAX_CREDIT_CODES as readonly string[]).includes(code)
  );
}

export function isRetirementPensionAccountType(
  code: string | null | undefined,
): boolean {
  return (
    code != null &&
    (RETIREMENT_PENSION_CODES as readonly string[]).includes(code)
  );
}
