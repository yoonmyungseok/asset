import { TAX_CARD_2027_DRAFT, type TaxDeductionCode } from '@/lib/data/tax-card-rules-2027';

export const CASH_RECEIPT_TAG = '현금영수증' as const;
export const CASH_RECEIPT_UNISSUED_TAG = '미발급확정' as const;

export type TaxSpecialDeductionTagName = '전통시장' | '도서공연';
export type TaxDeductionTagName =
  | TaxSpecialDeductionTagName
  | typeof CASH_RECEIPT_TAG
  | typeof CASH_RECEIPT_UNISSUED_TAG;

export interface TaxDeductionTagMeta {
  code: Extract<TaxDeductionCode, 'MARKET' | 'BOOK_PERF'>;
  tag: TaxSpecialDeductionTagName;
  label: string;
  icon: string;
  /** 공제율(백분율 정수, 예: 40 = 40%). 기준표 초안에서 읽는다. */
  ratePercent: number;
  guide: string;
  zeroHint: string;
  matchCategories: ReadonlyArray<{ parent: string; name: string }>;
}

export interface CashReceiptTagMeta {
  code: Extract<TaxDeductionCode, 'DEBIT_CASH'>;
  tag: typeof CASH_RECEIPT_TAG;
  label: string;
  icon: string;
  ratePercent: number;
  guide: string;
}

export interface CashReceiptUnissuedTagMeta {
  code: 'EXCLUDED';
  tag: typeof CASH_RECEIPT_UNISSUED_TAG;
  label: string;
  icon: string;
  guide: string;
}

function getDraftRatePercent(
  code: Extract<TaxDeductionCode, 'MARKET' | 'BOOK_PERF' | 'DEBIT_CASH'>,
): number {
  const row = TAX_CARD_2027_DRAFT.rates.find((rate) => rate.code === code);
  return row ? Math.round(row.rate * 100) : 0;
}

/**
 * 연말정산 카드 공제 중 카테고리만으로 판정할 수 없는 수동 태그 메타데이터.
 * 시드 매핑(prisma/seed.ts)의 source_value('전통시장', '도서공연')와 정확히 일치해야 한다.
 */
export const TAX_DEDUCTION_TAGS: ReadonlyArray<TaxDeductionTagMeta> = [
  {
    code: 'MARKET',
    tag: '전통시장',
    label: '전통시장',
    icon: '🏪',
    ratePercent: getDraftRatePercent('MARKET'),
    guide: '재래시장·전통시장 가맹점만 선택 (대형마트·쿠팡 제외)',
    zeroHint: '장보기·외식 등 전통시장 거래에서 태그를 선택하면 집계됩니다.',
    matchCategories: [{ parent: '식비', name: '장보기' }],
  },
  {
    code: 'BOOK_PERF',
    tag: '도서공연',
    label: '도서·공연',
    icon: '🎭',
    ratePercent: getDraftRatePercent('BOOK_PERF'),
    guide: '도서·공연·박물관·미술관만 선택 (일반 OTT·멤버십 제외)',
    zeroHint: '문화·도서·공연 거래에서 태그를 선택하면 집계됩니다.',
    matchCategories: [
      { parent: '문화', name: '여가' },
      { parent: '문화', name: '구독' },
      { parent: '데이트', name: '문화' },
    ],
  },
];

/** 현금·계좌이체·선불 지출의 현금영수증 발급 여부 표시용 태그 메타데이터. */
export const CASH_RECEIPT_TAG_META: CashReceiptTagMeta = {
  code: 'DEBIT_CASH',
  tag: CASH_RECEIPT_TAG,
  label: '현금영수증 발급',
  icon: '🧾',
  ratePercent: getDraftRatePercent('DEBIT_CASH'),
  guide: '현금·계좌이체·선불 결제 중 현금영수증을 발급받은 건만 선택',
};

/** 현금영수증 미발급·공제 제외 확정 표시용 태그 메타데이터. */
export const CASH_RECEIPT_UNISSUED_TAG_META: CashReceiptUnissuedTagMeta = {
  code: 'EXCLUDED',
  tag: CASH_RECEIPT_UNISSUED_TAG,
  label: '미발급 확정',
  icon: '🚫',
  guide: '현금영수증 미발급·공제 제외로 확정 (미분류 목록에서 제외)',
};

const TAX_DEDUCTION_TAG_SET = new Set<string>([
  ...TAX_DEDUCTION_TAGS.map((item) => item.tag),
  CASH_RECEIPT_TAG,
  CASH_RECEIPT_UNISSUED_TAG,
]);

/** 지정한 태그 이름이 연말정산 수동 공제 태그인지 판별한다. */
export function isTaxDeductionTag(tagName: string): tagName is TaxDeductionTagName {
  return TAX_DEDUCTION_TAG_SET.has(tagName);
}

/** 선불 충전·교환형 결제수단 (충전·구매는 이동/제외 처리, 사용 시 소비 기록 + 현금영수증 발급 시 30% 공제) */
export const PREPAID_PAYMENT_METHODS = [
  '네이버페이',
  '상품권',
  '지역화폐',
] as const;

/** 현금영수증 발급(#현금영수증) 태그로 DEBIT_CASH 공제를 적용할 수 있는 결제수단 */
export const CASH_RECEIPT_ELIGIBLE_PAYMENT_METHODS = [
  '현금',
  '계좌이체',
  ...PREPAID_PAYMENT_METHODS,
] as const;

const PREPAID_PAYMENT_METHOD_SET = new Set<string>(PREPAID_PAYMENT_METHODS);
const CASH_RECEIPT_ELIGIBLE_PAYMENT_METHOD_SET = new Set<string>(
  CASH_RECEIPT_ELIGIBLE_PAYMENT_METHODS,
);

/** 선불 충전·교환형 결제수단(네이버페이·상품권·지역화폐)인지 판별한다. */
export function isPrepaidPaymentMethod(paymentMethodName?: string | null): boolean {
  return Boolean(paymentMethodName && PREPAID_PAYMENT_METHOD_SET.has(paymentMethodName));
}

/** 현금영수증 발급 토글을 적용할 수 있는 결제수단(현금·계좌이체·선불)인지 판별한다. */
export function isCashReceiptEligiblePayment(paymentMethodName?: string | null): boolean {
  return Boolean(
    paymentMethodName && CASH_RECEIPT_ELIGIBLE_PAYMENT_METHOD_SET.has(paymentMethodName),
  );
}

/** 결제수단 변경 시 카드 결제에 현금영수증·미발급확정 태그가 남지 않도록 정리한다. */
export function sanitizeTaxDeductionTagsForPayment(
  selectedTags: ReadonlyArray<TaxDeductionTagName>,
  paymentMethodName?: string | null,
): TaxDeductionTagName[] {
  return selectedTags.filter((tag) => {
    if (tag === CASH_RECEIPT_TAG) {
      return isCashReceiptEligiblePayment(paymentMethodName);
    }
    if (tag === CASH_RECEIPT_UNISSUED_TAG) {
      return paymentMethodName !== '카드';
    }
    return true;
  });
}

/** 거래의 전체 태그 목록에서 연말정산 공제 태그만 중복 없이 추출한다. */
export function extractTaxDeductionTags(tags: ReadonlyArray<string>): TaxDeductionTagName[] {
  const result: TaxDeductionTagName[] = [];
  for (const tag of tags) {
    if (isTaxDeductionTag(tag) && !result.includes(tag)) {
      result.push(tag);
    }
  }
  return result;
}

/**
 * 기존 일반 태그는 보존하고, 연말정산 공제 태그만 현재 선택 상태로 교체한다.
 */
export function mergeTaxDeductionTags(
  existingTags: ReadonlyArray<string>,
  selectedTaxTags: ReadonlyArray<TaxDeductionTagName>,
): string[] {
  const preserved: string[] = [];
  for (const tag of existingTags) {
    if (!isTaxDeductionTag(tag) && !preserved.includes(tag)) {
      preserved.push(tag);
    }
  }
  for (const tag of selectedTaxTags) {
    if (!preserved.includes(tag)) {
      preserved.push(tag);
    }
  }
  return preserved;
}

/**
 * 공제 태그 칩을 1탭 토글한 다음 선택 배열을 반환한다.
 * - `미발급확정`을 켜면 다른 공제 태그(`현금영수증`, `전통시장`, `도서공연`)를 모두 해제한다.
 * - 다른 공제 태그를 켜면 `미발급확정`을 자동으로 해제한다.
 */
export function toggleTaxDeductionTag(
  selected: ReadonlyArray<TaxDeductionTagName>,
  target: TaxDeductionTagName,
): TaxDeductionTagName[] {
  if (selected.includes(target)) {
    return selected.filter((tag) => tag !== target);
  }
  if (target === CASH_RECEIPT_UNISSUED_TAG) {
    return [CASH_RECEIPT_UNISSUED_TAG];
  }
  return [...selected.filter((tag) => tag !== CASH_RECEIPT_UNISSUED_TAG), target];
}

/**
 * 가계부 목록의 원클릭 처리용 헬퍼.
 * 기존 일반 태그는 보존하면서 대상 공제 태그를 상호 배타 규칙에 맞게 적용한 최종 태그 배열을 반환한다.
 */
export function applyQuickTaxDeductionTag(
  existingTags: ReadonlyArray<string>,
  target: TaxDeductionTagName,
  paymentMethodName?: string | null,
): string[] {
  const currentTaxTags = extractTaxDeductionTags(existingTags);
  const nextTaxTags = currentTaxTags.includes(target)
    ? currentTaxTags
    : toggleTaxDeductionTag(currentTaxTags, target);
  const sanitized = sanitizeTaxDeductionTagsForPayment(nextTaxTags, paymentMethodName);
  return mergeTaxDeductionTags(existingTags, sanitized);
}

/**
 * 선택된 카테고리 경로(부모·자식 이름)에 따라 문맥상 강조할 공제 태그를 반환한다.
 * 잎 이름 중복(예: 데이트/문화)을 피하기 위해 부모 이름까지 함께 비교한다.
 */
export function getHighlightedTaxDeductionTag(
  parentName?: string | null,
  categoryName?: string | null,
): TaxSpecialDeductionTagName | null {
  if (!parentName || !categoryName) return null;
  for (const meta of TAX_DEDUCTION_TAGS) {
    if (
      meta.matchCategories.some(
        (match) => match.parent === parentName && match.name === categoryName,
      )
    ) {
      return meta.tag;
    }
  }
  return null;
}

export interface TaxCategoryHint {
  tone: 'excluded' | 'info';
  message: string;
}

const TAX_CATEGORY_HINTS: ReadonlyArray<{
  parent: string;
  name: string;
  hint: TaxCategoryHint;
}> = [
  {
    parent: '생활',
    name: '김포페이충전',
    hint: {
      tone: 'excluded',
      message: '충전은 카드공제에서 제외됩니다. 실제 사용 시 소비 카테고리로 기록하세요.',
    },
  },
  {
    parent: '주거',
    name: '월세',
    hint: {
      tone: 'excluded',
      message: '월세는 카드공제 제외 — 요건 충족 시 별도 월세액 세액공제 대상입니다.',
    },
  },
  {
    parent: '생활',
    name: '보험',
    hint: {
      tone: 'excluded',
      message: '보험료는 카드공제 제외 — 보장성 보험료는 별도 세액공제 대상입니다.',
    },
  },
  {
    parent: '생활',
    name: '의료',
    hint: {
      tone: 'info',
      message: '카드결제분은 카드공제 유지 — 요건 충족 시 의료비 세액공제도 별도 확인하세요.',
    },
  },
  {
    parent: '주거',
    name: '관리비',
    hint: {
      tone: 'excluded',
      message: '관리비·공과금은 카드공제에서 제외됩니다.',
    },
  },
  {
    parent: '주거',
    name: '공과금',
    hint: {
      tone: 'excluded',
      message: '관리비·공과금은 카드공제에서 제외됩니다.',
    },
  },
  {
    parent: '기타',
    name: '지방세',
    hint: {
      tone: 'excluded',
      message: '세금 납부는 카드공제에서 제외됩니다.',
    },
  },
  {
    parent: '기타',
    name: '세금',
    hint: {
      tone: 'excluded',
      message: '세금 납부는 카드공제에서 제외됩니다.',
    },
  },
  {
    parent: '생활',
    name: '로또',
    hint: {
      tone: 'excluded',
      message: '복권 구입은 카드공제에서 제외됩니다.',
    },
  },
  {
    parent: '투자',
    name: '코인',
    hint: {
      tone: 'excluded',
      message: '자산 매수는 소비 지출이 아니므로 카드공제에서 제외됩니다.',
    },
  },
  {
    parent: '생활',
    name: '통신비',
    hint: {
      tone: 'info',
      message: '카드결제는 기본 공제 대상이나, 기기 할부금 등은 제외될 수 있습니다.',
    },
  },
  {
    parent: '문화',
    name: '구독',
    hint: {
      tone: 'info',
      message: '일반 OTT·멤버십은 도서·공연(30%)이 아닌 일반 결제수단 공제율이 적용됩니다.',
    },
  },
  {
    parent: '교통',
    name: '대중교통',
    hint: {
      tone: 'info',
      message: '2027년부터 대중교통 우대가 삭제되어 결제수단 기본 공제율이 적용됩니다.',
    },
  },
  {
    parent: '교통',
    name: '따릉이',
    hint: {
      tone: 'info',
      message: '2027년부터 대중교통 우대가 삭제되어 결제수단 기본 공제율이 적용됩니다.',
    },
  },
];

/**
 * 선택된 카테고리 경로(부모·자식 이름)에 따라 연말정산 기준상 헷갈리기 쉬운
 * 안내 한 줄 힌트를 반환한다. 중복 잎 이름 충돌 방지를 위해 부모 이름까지 비교한다.
 */
export function getTaxCategoryHint(
  parentName?: string | null,
  categoryName?: string | null,
): TaxCategoryHint | null {
  if (!parentName || !categoryName) return null;
  return (
    TAX_CATEGORY_HINTS.find(
      (item) => item.parent === parentName && item.name === categoryName,
    )?.hint ?? null
  );
}

/**
 * 공제 태그(전통시장·도서공연)가 켜져 있는데 카드·현금이 아닌 결제수단(예: 계좌이체·선불)에서
 * 현금영수증 태그 없이 선택된 경우 안내 문구 표시 여부를 반환한다.
 */
export function shouldShowNonEligiblePaymentHint(
  selectedTaxTags: ReadonlyArray<TaxDeductionTagName>,
  paymentMethodName?: string | null,
): boolean {
  if (!paymentMethodName) return false;
  const hasSpecialTag = selectedTaxTags.some(
    (tag) => tag !== CASH_RECEIPT_TAG && tag !== CASH_RECEIPT_UNISSUED_TAG,
  );
  if (!hasSpecialTag) return false;
  if (paymentMethodName === '카드' || paymentMethodName === '현금') return false;
  return !selectedTaxTags.includes(CASH_RECEIPT_TAG);
}
