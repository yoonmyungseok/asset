import { TAX_CARD_2027_DRAFT, type TaxDeductionCode } from '@/lib/data/tax-card-rules-2027';

export const CASH_RECEIPT_TAG = '현금영수증' as const;

export type TaxSpecialDeductionTagName = '전통시장' | '도서공연';
export type TaxDeductionTagName = TaxSpecialDeductionTagName | typeof CASH_RECEIPT_TAG;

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

/** 현금·계좌이체 지출의 현금영수증 발급 여부 표시용 태그 메타데이터. */
export const CASH_RECEIPT_TAG_META: CashReceiptTagMeta = {
  code: 'DEBIT_CASH',
  tag: CASH_RECEIPT_TAG,
  label: '현금영수증 발급',
  icon: '🧾',
  ratePercent: getDraftRatePercent('DEBIT_CASH'),
  guide: '현금·계좌이체 지출 중 현금영수증을 발급받은 건만 선택',
};

const TAX_DEDUCTION_TAG_SET = new Set<string>([
  ...TAX_DEDUCTION_TAGS.map((item) => item.tag),
  CASH_RECEIPT_TAG,
]);

/** 지정한 태그 이름이 연말정산 수동 공제 태그인지 판별한다. */
export function isTaxDeductionTag(tagName: string): tagName is TaxDeductionTagName {
  return TAX_DEDUCTION_TAG_SET.has(tagName);
}

/** 현금영수증 발급 토글을 적용할 수 있는 결제수단(현금·계좌이체)인지 판별한다. */
export function isCashReceiptEligiblePayment(paymentMethodName?: string | null): boolean {
  return paymentMethodName === '현금' || paymentMethodName === '계좌이체';
}

/** 결제수단 변경 시 카드 결제에 현금영수증 태그가 남지 않도록 정리한다. */
export function sanitizeTaxDeductionTagsForPayment(
  selectedTags: ReadonlyArray<TaxDeductionTagName>,
  paymentMethodName?: string | null,
): TaxDeductionTagName[] {
  if (isCashReceiptEligiblePayment(paymentMethodName)) {
    return [...selectedTags];
  }
  return selectedTags.filter((tag) => tag !== CASH_RECEIPT_TAG);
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

/** 공제 태그 칩을 1탭 토글한 다음 선택 배열을 반환한다. */
export function toggleTaxDeductionTag(
  selected: ReadonlyArray<TaxDeductionTagName>,
  target: TaxDeductionTagName,
): TaxDeductionTagName[] {
  return selected.includes(target)
    ? selected.filter((tag) => tag !== target)
    : [...selected, target];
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

/**
 * 공제 태그(전통시장·도서공연)가 켜져 있는데 카드·현금이 아닌 결제수단(예: 계좌이체)에서
 * 현금영수증 태그 없이 선택된 경우 안내 문구 표시 여부를 반환한다.
 */
export function shouldShowNonEligiblePaymentHint(
  selectedTaxTags: ReadonlyArray<TaxDeductionTagName>,
  paymentMethodName?: string | null,
): boolean {
  if (!paymentMethodName) return false;
  const hasSpecialTag = selectedTaxTags.some((tag) => tag !== CASH_RECEIPT_TAG);
  if (!hasSpecialTag) return false;
  if (paymentMethodName === '카드' || paymentMethodName === '현금') return false;
  return !selectedTaxTags.includes(CASH_RECEIPT_TAG);
}
