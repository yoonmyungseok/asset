// 2027년 귀속 신용카드등 소득공제 기준표 — 공식 확정값(confirmed)
//
// 근거: 조세특례제한법 제126조의2
//   - 2025.12.23 개정: 자녀·손자녀 등 부양가족(자녀등) 수별 기본한도 신설,
//     일몰 2028.12.31로 연장
//   - 2026.12.22 개정(2027.1.1 시행): 대중교통 우대 항목(제2항제2호) 삭제,
//     문화체육사용분의 총급여 7,000만원 초과 제외 규정 삭제(급여 무관 30%),
//     추가한도 제2항제1호·제3호 합계로 변경(7천만원 이하 200만원·초과 100만원)
//   - 같은 법 시행령 제121조의2 ⑱(2026.2.27 신설): 자녀등 정의
//     (거주자의 직계비속 + 소득 100만원 이하/근로소득만 500만원 이하,
//      20세 이하(장애인 제외), 타 거주자 기본공제 미적용)
// 법제처 국가법령정보센터에서 2026-12-27 확인. 2027년 사용분(2028년 초 연말정산)에는
// [시행일: 2027.1.1] 본문이 적용된다.
//
// 잔여 확인 사항: 1.2억원 초과 구간의 기본한도 200만원은 개정 전 3구간 틀의 잔재로
// 보인다(현행법 ⑩은 7천만원 기준 2구간). 구조 변경이 필요해 별도 결정 후 반영한다.

export type TaxDeductionCode =
  | "CREDIT"
  | "DEBIT_CASH"
  | "BOOK_PERF"
  | "MARKET";

export interface TaxCardRateRow {
  code: TaxDeductionCode;
  label: string;
  /** 공제율. 예: 0.15 = 15% */
  rate: number;
  appliesTo: string;
  note: string;
}

export interface TaxChildLimitTier {
  /** 이 값 이상의 공제 대상 자녀 수에 적용 (가장 큰 minChildCount 행 우선) */
  minChildCount: number;
  /** 기본 공제한도(원) — 확정값 */
  baseLimit: number;
  /** 화면 표시용 구간 설명 */
  label: string;
}

export interface TaxSalaryBracket {
  /** 총급여 상한(원). null = 상한 없음 */
  maxTotalSalary: number | null;
  label: string;
  /** 기본 공제한도(원) — 무자녀/레거시 fallback */
  baseLimit: number;
  /** 자녀 수별 기본 공제한도 구간 — 확정값 */
  childTiers: TaxChildLimitTier[];
}

export interface TaxExtraLimitTier {
  /** 총급여 상한(원). null = 상한 없음 */
  maxTotalSalary: number | null;
  /** 추가 공제한도(원) — 확정값 */
  amount: number;
  /** 화면 표시용 구간 설명 */
  label: string;
}

export interface TaxDefaultMapping {
  source: string;
  deductionCode: TaxDeductionCode | "EXCLUDED";
  reason: string;
}

export interface TaxCardYearDraft {
  year: number;
  status: "draft-assumption" | "confirmed";
  /** 시작선 비율: 총급여 × thresholdRate 초과분부터 공제 */
  thresholdRate: number;
  sourceNote: string;
  rates: TaxCardRateRow[];
  baseLimits: TaxSalaryBracket[];
  /** 전통시장·도서공연 추가한도(확정값, 총급여 구간별 상한) */
  extraLimit: {
    target: string;
    note: string;
    tiers: TaxExtraLimitTier[];
  };
  exclusions: string[];
  defaultMappings: TaxDefaultMapping[];
  todos: string[];
}

export const TAX_CARD_2027_DRAFT: TaxCardYearDraft = {
  year: 2027,
  status: "confirmed",
  thresholdRate: 0.25,
  sourceNote:
    "확정값(confirmed, M2-1). 근거: 조세특례제한법 제126조의2(2025.12.23 개정·2026.12.22 개정 2027.1.1 시행) 및 같은 법 시행령 제121조의2 ⑱(2026.2.27 신설). 법제처 국가법령정보센터 https://www.law.go.kr/법령/조세특례제한법/제126조의2, https://www.law.go.kr/법령/조세특례제한법시행령/제121조의2, 국세청 연말정산 종합 안내 https://www.nts.go.kr/nts/cm/cntnts/cntntsView.do?mi=6645&cntntsId=238938. 조사일 2026-12-27.",
  rates: [
    {
      code: "CREDIT",
      label: "신용카드",
      rate: 0.15,
      appliesTo: "Card.card_type = credit",
      note: "확정. 조특법 제126조의2 제2항제5호.",
    },
    {
      code: "DEBIT_CASH",
      label: "체크카드·현금영수증",
      rate: 0.3,
      appliesTo: "Card.card_type = debit 또는 현금·계좌이체·선불(네이버페이·상품권·지역화폐) + #현금영수증 태그",
      note: "확정. 같은 조 제2항제4호. 현금·계좌이체·선불 결제는 현금영수증 발급 태그가 있는 건만 집계한다.",
    },
    {
      code: "BOOK_PERF",
      label: "도서·공연·박물관·미술관",
      rate: 0.3,
      appliesTo: "문화 카테고리 중 도서·공연 해당분(태그로 지정)",
      note: "확정. 같은 조 제2항제3호. 2027년 귀속부터 총급여 7,000만원 초과 제외 규정이 삭제되어 급여와 무관하게 30% 적용.",
    },
    {
      code: "MARKET",
      label: "전통시장",
      rate: 0.4,
      appliesTo: "전통시장 가맹점(태그로 지정)",
      note: "확정. 같은 조 제2항제1호. 카테고리 자동 판정 불가, 태그 지정 전제.",
    },
  ],
  baseLimits: [
    {
      maxTotalSalary: 70_000_000,
      label: "총급여 7,000만원 이하",
      baseLimit: 3_000_000,
      childTiers: [
        { minChildCount: 0, baseLimit: 3_000_000, label: "총급여 7,000만원 이하 · 무자녀" },
        { minChildCount: 1, baseLimit: 3_500_000, label: "총급여 7,000만원 이하 · 자녀 1명" },
        { minChildCount: 2, baseLimit: 4_000_000, label: "총급여 7,000만원 이하 · 자녀 2명 이상" },
      ],
    },
    {
      maxTotalSalary: 120_000_000,
      label: "총급여 7,000만원 초과 1.2억원 이하",
      baseLimit: 2_500_000,
      childTiers: [
        { minChildCount: 0, baseLimit: 2_500_000, label: "총급여 7,000만원 초과 1.2억원 이하 · 무자녀" },
        { minChildCount: 1, baseLimit: 2_750_000, label: "총급여 7,000만원 초과 1.2억원 이하 · 자녀 1명" },
        { minChildCount: 2, baseLimit: 3_000_000, label: "총급여 7,000만원 초과 1.2억원 이하 · 자녀 2명 이상" },
      ],
    },
    {
      maxTotalSalary: null,
      label: "총급여 1.2억원 초과",
      baseLimit: 2_000_000,
      childTiers: [
        { minChildCount: 0, baseLimit: 2_000_000, label: "총급여 1.2억원 초과 · 무자녀" },
        { minChildCount: 1, baseLimit: 2_750_000, label: "총급여 1.2억원 초과 · 자녀 1명" },
        { minChildCount: 2, baseLimit: 3_000_000, label: "총급여 1.2억원 초과 · 자녀 2명 이상" },
      ],
    },
  ],
  extraLimit: {
    target: "전통시장·도서공연 합산 추가분",
    note: "확정. 같은 조 제11항제1호: 제2항제1호·제3호 금액 합계액(7천만원 이하 연 200만원·초과 연 100만원 한도).",
    tiers: [
      { maxTotalSalary: 70_000_000, amount: 2_000_000, label: "총급여 7,000만원 이하" },
      { maxTotalSalary: null, amount: 1_000_000, label: "총급여 7,000만원 초과" },
    ],
  },
  exclusions: [
    "세금·공과금(주거/관리비·공과금, 기타/지방세·세금)",
    "보험료(생활/보험)",
    "월세(별도 월세액 공제와 중복 불가 가정)",
    "내부이체·카드대금 정산(지출이 아닌 이동)",
    "로또·김포페이충전·반환예정·투자/코인(공제 대상 아님)",
    "통신비 중 기기할부금 등 공제 제외분(확정 후 분류)",
  ],
  defaultMappings: [
    { source: "Card.card_type = credit", deductionCode: "CREDIT", reason: "기본 매핑" },
    { source: "Card.card_type = debit", deductionCode: "DEBIT_CASH", reason: "기본 매핑" },
    { source: "현금·계좌이체·선불 + 태그 현금영수증 (cash_receipt = issued)", deductionCode: "DEBIT_CASH", reason: "현금영수증 발급분만 공제 집계" },
    { source: "카드 외 지출 + 태그 미발급확정 (cash_receipt = unissued)", deductionCode: "EXCLUDED", reason: "현금영수증 미발급·공제 제외 확정" },
    { source: "Category = 문화 + 태그 도서공연", deductionCode: "BOOK_PERF", reason: "수동 태그 필요" },
    { source: "태그 전통시장", deductionCode: "MARKET", reason: "수동 태그 필요" },
    { source: "Category = 주거/월세·관리비·공과금, 생활/보험·카드대금·로또·김포페이충전, 반환예정, 기타/지방세·세금, 투자/코인, type = transfer", deductionCode: "EXCLUDED", reason: "지출이 아닌 이동 또는 제외 항목" },
  ],
  todos: [
    "1.2억원 초과 구간 기본한도 200만원의 2027년 법적 근거 확인(현행법 ⑩은 7천만원 기준 2구간)",
    "통신비 기기할부 제외분 확정 후 분류",
  ],
};

/** 시작선 계산: 총급여 × 25%. 저장용이 아니라 표시·집계용이다. */
export function getTaxCardThreshold(totalSalary: number): number {
  if (!Number.isFinite(totalSalary) || totalSalary <= 0) return 0;
  return Math.floor(totalSalary * TAX_CARD_2027_DRAFT.thresholdRate);
}
