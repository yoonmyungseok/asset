import { describe, expect, it } from 'vitest';

import {
  CASH_RECEIPT_ELIGIBLE_PAYMENT_METHODS,
  CASH_RECEIPT_TAG,
  CASH_RECEIPT_TAG_META,
  CASH_RECEIPT_UNISSUED_TAG,
  CASH_RECEIPT_UNISSUED_TAG_META,
  PREPAID_PAYMENT_METHODS,
  TAX_DEDUCTION_TAGS,
  applyQuickTaxDeductionTag,
  extractTaxDeductionTags,
  getHighlightedTaxDeductionTag,
  getTaxCategoryHint,
  isCashReceiptEligiblePayment,
  isPrepaidPaymentMethod,
  mergeTaxDeductionTags,
  sanitizeTaxDeductionTagsForPayment,
  shouldShowNonEligiblePaymentHint,
  toggleTaxDeductionTag,
} from '@/lib/utils/tax-deduction-tags';

describe('TAX_DEDUCTION_TAGS', () => {
  it('시드 매핑 태그명 및 2027 기준표 공제율과 일치한다', () => {
    expect(TAX_DEDUCTION_TAGS.map((item) => ({ code: item.code, tag: item.tag, rate: item.ratePercent }))).toEqual([
      { code: 'MARKET', tag: '전통시장', rate: 40 },
      { code: 'BOOK_PERF', tag: '도서공연', rate: 30 },
    ]);
  });
});

describe('extractTaxDeductionTags', () => {
  it('일반 태그를 제외하고 공제 태그만 중복 없이 추출한다', () => {
    expect(extractTaxDeductionTags(['여행', '전통시장', '가족', '전통시장', '도서공연'])).toEqual([
      '전통시장',
      '도서공연',
    ]);
  });
});

describe('mergeTaxDeductionTags', () => {
  it('기존 일반 태그는 유지하면서 공제 태그만 교체한다', () => {
    expect(mergeTaxDeductionTags(['여행', '전통시장', '가족'], ['도서공연'])).toEqual([
      '여행',
      '가족',
      '도서공연',
    ]);
  });

  it('공제 태그를 모두 해제해도 일반 태그는 보존한다', () => {
    expect(mergeTaxDeductionTags(['여행', '전통시장'], [])).toEqual(['여행']);
  });

  it('신규 거래에서 미선택이면 빈 배열을 반환한다', () => {
    expect(mergeTaxDeductionTags([], [])).toEqual([]);
  });
});

describe('toggleTaxDeductionTag', () => {
  it('선택되지 않은 태그를 추가하고 선택된 태그를 해제한다', () => {
    expect(toggleTaxDeductionTag([], '전통시장')).toEqual(['전통시장']);
    expect(toggleTaxDeductionTag(['전통시장'], '도서공연')).toEqual(['전통시장', '도서공연']);
    expect(toggleTaxDeductionTag(['전통시장', '도서공연'], '전통시장')).toEqual(['도서공연']);
  });
});

describe('getHighlightedTaxDeductionTag', () => {
  it('식비/장보기는 전통시장을 강조한다', () => {
    expect(getHighlightedTaxDeductionTag('식비', '장보기')).toBe('전통시장');
    expect(getHighlightedTaxDeductionTag('식비', '외식')).toBeNull();
  });

  it('문화/여가, 문화/구독, 데이트/문화는 도서공연을 강조한다', () => {
    expect(getHighlightedTaxDeductionTag('문화', '여가')).toBe('도서공연');
    expect(getHighlightedTaxDeductionTag('문화', '구독')).toBe('도서공연');
    expect(getHighlightedTaxDeductionTag('데이트', '문화')).toBe('도서공연');
  });

  it('부모 이름이 없거나 다른 경로이면 강조하지 않는다', () => {
    expect(getHighlightedTaxDeductionTag(null, '장보기')).toBeNull();
    expect(getHighlightedTaxDeductionTag('생활', '쇼핑')).toBeNull();
    expect(getHighlightedTaxDeductionTag('기타', '문화')).toBeNull();
  });
});

describe('shouldShowNonEligiblePaymentHint', () => {
  it('공제 태그가 선택되고 카드·현금 외 결제수단이면 true를 반환한다(현금영수증 동시 선택 시 제외)', () => {
    expect(shouldShowNonEligiblePaymentHint(['전통시장'], '계좌이체')).toBe(true);
    expect(shouldShowNonEligiblePaymentHint(['전통시장'], '네이버페이')).toBe(true);
    expect(shouldShowNonEligiblePaymentHint(['전통시장', CASH_RECEIPT_TAG], '네이버페이')).toBe(false);
    expect(shouldShowNonEligiblePaymentHint(['전통시장', CASH_RECEIPT_TAG], '계좌이체')).toBe(false);
    expect(shouldShowNonEligiblePaymentHint([CASH_RECEIPT_TAG], '계좌이체')).toBe(false);
    expect(shouldShowNonEligiblePaymentHint(['전통시장'], '카드')).toBe(false);
    expect(shouldShowNonEligiblePaymentHint(['도서공연'], '현금')).toBe(false);
    expect(shouldShowNonEligiblePaymentHint([], '계좌이체')).toBe(false);
    expect(shouldShowNonEligiblePaymentHint(['전통시장'], null)).toBe(false);
  });
});

describe('현금영수증 태그 유틸', () => {
  it('메타 공제율이 기준표 DEBIT_CASH(30%)와 일치하고 결제수단별 정리가 동작한다', () => {
    expect(CASH_RECEIPT_TAG_META.ratePercent).toBe(30);
    expect(PREPAID_PAYMENT_METHODS).toEqual(['네이버페이', '상품권', '지역화폐']);
    expect(CASH_RECEIPT_ELIGIBLE_PAYMENT_METHODS).toEqual([
      '현금',
      '계좌이체',
      '네이버페이',
      '상품권',
      '지역화폐',
    ]);
    expect(isCashReceiptEligiblePayment('현금')).toBe(true);
    expect(isCashReceiptEligiblePayment('계좌이체')).toBe(true);
    expect(isCashReceiptEligiblePayment('네이버페이')).toBe(true);
    expect(isCashReceiptEligiblePayment('상품권')).toBe(true);
    expect(isCashReceiptEligiblePayment('지역화폐')).toBe(true);
    expect(isCashReceiptEligiblePayment('카드')).toBe(false);
    expect(isPrepaidPaymentMethod('네이버페이')).toBe(true);
    expect(isPrepaidPaymentMethod('상품권')).toBe(true);
    expect(isPrepaidPaymentMethod('지역화폐')).toBe(true);
    expect(isPrepaidPaymentMethod('현금')).toBe(false);
    expect(isPrepaidPaymentMethod('카드')).toBe(false);
    expect(sanitizeTaxDeductionTagsForPayment(['전통시장', CASH_RECEIPT_TAG], '카드')).toEqual(['전통시장']);
    expect(sanitizeTaxDeductionTagsForPayment(['전통시장', CASH_RECEIPT_TAG], '네이버페이')).toEqual([
      '전통시장',
      CASH_RECEIPT_TAG,
    ]);
    expect(sanitizeTaxDeductionTagsForPayment(['전통시장', CASH_RECEIPT_TAG], '계좌이체')).toEqual([
      '전통시장',
      CASH_RECEIPT_TAG,
    ]);
    expect(extractTaxDeductionTags(['일반', CASH_RECEIPT_TAG, '전통시장'])).toEqual([
      CASH_RECEIPT_TAG,
      '전통시장',
    ]);
  });
});

describe('미발급 확정 태그 및 원클릭 적용 유틸', () => {
  it('미발급확정 태그는 현금영수증·특별 공제 태그와 상호 배타적으로 토글된다', () => {
    expect(CASH_RECEIPT_UNISSUED_TAG_META.code).toBe('EXCLUDED');
    expect(toggleTaxDeductionTag([CASH_RECEIPT_TAG, '전통시장'], CASH_RECEIPT_UNISSUED_TAG)).toEqual([
      CASH_RECEIPT_UNISSUED_TAG,
    ]);
    expect(toggleTaxDeductionTag([CASH_RECEIPT_UNISSUED_TAG], CASH_RECEIPT_TAG)).toEqual([
      CASH_RECEIPT_TAG,
    ]);
    expect(toggleTaxDeductionTag([CASH_RECEIPT_UNISSUED_TAG], '도서공연')).toEqual(['도서공연']);
    expect(toggleTaxDeductionTag([CASH_RECEIPT_UNISSUED_TAG], CASH_RECEIPT_UNISSUED_TAG)).toEqual([]);
  });

  it('카드 결제 전환 시 미발급확정 태그를 제거하지만 미지정 결제수단에서는 유지한다', () => {
    expect(sanitizeTaxDeductionTagsForPayment([CASH_RECEIPT_UNISSUED_TAG], '카드')).toEqual([]);
    expect(sanitizeTaxDeductionTagsForPayment([CASH_RECEIPT_UNISSUED_TAG], '현금')).toEqual([
      CASH_RECEIPT_UNISSUED_TAG,
    ]);
    expect(sanitizeTaxDeductionTagsForPayment([CASH_RECEIPT_UNISSUED_TAG], null)).toEqual([
      CASH_RECEIPT_UNISSUED_TAG,
    ]);
  });

  it('원클릭 태그 적용 시 일반 태그는 보존하고 공제 태그만 상호 배타 규칙으로 반영한다', () => {
    expect(applyQuickTaxDeductionTag(['가족', '저녁'], CASH_RECEIPT_TAG, '현금')).toEqual([
      '가족',
      '저녁',
      CASH_RECEIPT_TAG,
    ]);
    expect(
      applyQuickTaxDeductionTag(['가족', CASH_RECEIPT_TAG], CASH_RECEIPT_UNISSUED_TAG, '계좌이체'),
    ).toEqual(['가족', CASH_RECEIPT_UNISSUED_TAG]);
    expect(
      applyQuickTaxDeductionTag(['가족', CASH_RECEIPT_UNISSUED_TAG], '전통시장', '현금'),
    ).toEqual(['가족', '전통시장']);
  });
});

describe('getTaxCategoryHint', () => {
  it('김포페이충전·월세·보험 등 카드공제 제외 카테고리에 excluded 힌트를 반환한다', () => {
    expect(getTaxCategoryHint('생활', '김포페이충전')?.tone).toBe('excluded');
    expect(getTaxCategoryHint('주거', '월세')?.tone).toBe('excluded');
    expect(getTaxCategoryHint('생활', '보험')?.tone).toBe('excluded');
    expect(getTaxCategoryHint('기타', '지방세')?.tone).toBe('excluded');
    expect(getTaxCategoryHint('투자', '코인')?.tone).toBe('excluded');
  });

  it('의료·통신비·문화/구독·대중교통 등 유의 카테고리에 info 힌트를 반환한다', () => {
    expect(getTaxCategoryHint('생활', '의료')?.tone).toBe('info');
    expect(getTaxCategoryHint('생활', '통신비')?.tone).toBe('info');
    expect(getTaxCategoryHint('문화', '구독')?.tone).toBe('info');
    expect(getTaxCategoryHint('교통', '대중교통')?.tone).toBe('info');
  });

  it('부모 이름이 없거나 일반 카테고리이면 null을 반환한다', () => {
    expect(getTaxCategoryHint(null, '월세')).toBeNull();
    expect(getTaxCategoryHint('식비', '외식')).toBeNull();
    expect(getTaxCategoryHint('데이트', '월세')).toBeNull();
  });
});
