// 2027년 귀속 신용카드등 소득공제 기준표 — 가정치 시드 초안
//
// 상태: DRAFT-ASSUMPTION. 2027년 세법 확정값이 아니다.
// 확정 공지(국세청) 확인 후 수치만 교체하는 것을 전제로 둔다.
// 구조는 2026년 현행 틀(총급여 25% 초과분, 유형별 차등 공제율, 총급여 구간별 한도)을 복사한 것이다.

export type TaxDeductionCode =
  | "CREDIT"
  | "DEBIT_CASH"
  | "BOOK_PERF"
  | "MARKET"
  | "TRANSIT";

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
  /** 기본 공제한도(원) — 가정치 */
  baseLimit: number;
  /** 화면 표시용 구간 설명 */
  label: string;
}

export interface TaxSalaryBracket {
  /** 총급여 상한(원). null = 상한 없음 */
  maxTotalSalary: number | null;
  label: string;
  /** 기본 공제한도(원) — 무자녀/레거시 fallback 가정치 */
  baseLimit: number;
  /** 자녀 수별 기본 공제한도 구간 — 가정치 */
  childTiers: TaxChildLimitTier[];
}

export interface TaxDefaultMapping {
  source: string;
  deductionCode: TaxDeductionCode | "EXCLUDED";
  reason: string;
}

export interface TaxCardYearDraft {
  year: number;
  status: "draft-assumption";
  /** 시작선 비율: 총급여 × thresholdRate 초과분부터 공제 */
  thresholdRate: number;
  sourceNote: string;
  rates: TaxCardRateRow[];
  baseLimits: TaxSalaryBracket[];
  /** 전통시장·대중교통·도서공연 추가한도(가정치, 합산 상한) */
  extraLimit: {
    amount: number;
    target: string;
    note: string;
  };
  exclusions: string[];
  defaultMappings: TaxDefaultMapping[];
  todos: string[];
}

export const TAX_CARD_2027_DRAFT: TaxCardYearDraft = {
  year: 2027,
  status: "draft-assumption",
  thresholdRate: 0.25,
  sourceNote:
    "가정치 초안. 2027년 귀속 확정 세율·한도가 아니다. 국세청 2027년 연말정산 안내 확인 후 rates/baseLimits/extraLimit만 교체한다.",
  rates: [
    {
      code: "CREDIT",
      label: "신용카드",
      rate: 0.15,
      appliesTo: "Card.card_type = credit",
      note: "가정치. 현행 틀 유지 가정.",
    },
    {
      code: "DEBIT_CASH",
      label: "체크카드·현금영수증",
      rate: 0.3,
      appliesTo: "Card.card_type = debit 또는 현금·계좌이체 + #현금영수증 태그",
      note: "가정치. 현금·계좌이체는 현금영수증 발급 태그가 있는 건만 집계한다.",
    },
    {
      code: "BOOK_PERF",
      label: "도서·공연·박물관·미술관",
      rate: 0.3,
      appliesTo: "문화 카테고리 중 도서·공연 해당분(태그로 지정)",
      note: "가정치. 총급여 7,000만원 이하만 적용되던 조건이 유지된다고 가정.",
    },
    {
      code: "MARKET",
      label: "전통시장",
      rate: 0.4,
      appliesTo: "전통시장 가맹점(태그로 지정)",
      note: "가정치. 카테고리 자동 판정 불가, 태그 지정 전제.",
    },
    {
      code: "TRANSIT",
      label: "대중교통",
      rate: 0.4,
      appliesTo: "교통 > 대중교통 카테고리",
      note: "가정치. 기존 시드 CATEGORY_SEEDS의 교통/대중교통과 연결.",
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
        { minChildCount: 0, baseLimit: 2_500_000, label: "총급여 7,000만원 초과 1.2억원 이하" },
      ],
    },
    {
      maxTotalSalary: null,
      label: "총급여 1.2억원 초과",
      baseLimit: 2_000_000,
      childTiers: [
        { minChildCount: 0, baseLimit: 2_000_000, label: "총급여 1.2억원 초과" },
      ],
    },
  ],
  extraLimit: {
    amount: 3_000_000,
    target: "전통시장·대중교통·도서공연 합산 추가분",
    note: "가정치. 항목별 세분 한도는 확정안 확인 후 분리한다.",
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
    { source: "현금·계좌이체 + 태그 현금영수증 (cash_receipt = issued)", deductionCode: "DEBIT_CASH", reason: "현금영수증 발급분만 공제 집계" },
    { source: "Category = 교통/대중교통", deductionCode: "TRANSIT", reason: "CATEGORY_SEEDS와 일치" },
    { source: "Category = 교통/따릉이", deductionCode: "TRANSIT", reason: "공공자전거 대중교통 가정" },
    { source: "Category = 문화 + 태그 도서공연", deductionCode: "BOOK_PERF", reason: "수동 태그 필요" },
    { source: "태그 전통시장", deductionCode: "MARKET", reason: "수동 태그 필요" },
    { source: "Category = 주거/월세·관리비·공과금, 생활/보험·카드대금·로또·김포페이충전, 반환예정, 기타/지방세·세금, 투자/코인, type = transfer", deductionCode: "EXCLUDED", reason: "지출이 아닌 이동 또는 제외 항목" },
  ],
  todos: [
    "국세청 2027년 귀속 공제율·한도 확정 후 rates/baseLimits/extraLimit 교체",
    "총급여 7,000만원 초과 구간의 자녀 수별 기본한도 차등 및 공제 대상 자녀 정의 공식 확인",
    "BOOK_PERF 총급여 조건(7,000만원 이하) 유지 여부 확인",
    "따릉이 대중교통 포함, 로또 제외 여부 최종 확정",
    "통신비 기기할부 제외분 확정 후 분류",
  ],
};

/** 시작선 계산: 총급여 × 25%. 저장용이 아니라 표시·집계용이다. */
export function getTaxCardThreshold(totalSalary: number): number {
  if (!Number.isFinite(totalSalary) || totalSalary <= 0) return 0;
  return Math.floor(totalSalary * TAX_CARD_2027_DRAFT.thresholdRate);
}
