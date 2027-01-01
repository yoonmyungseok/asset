import {
  CASH_RECEIPT_TAG,
  CASH_RECEIPT_TAG_META,
  TAX_DEDUCTION_TAGS,
  extractTaxDeductionTags,
  isCashReceiptEligiblePayment,
  type TaxDeductionTagName,
} from '@/lib/utils/tax-deduction-tags';

export type RecommendableTaxTagName = Exclude<TaxDeductionTagName, '미발급확정'>;

export interface TaxTagKeywordRule {
  tag: RecommendableTaxTagName;
  /** 포함 시 추천 대상이 되는 키워드 목록 (소문자·공백 제거 정규화 후 부분 일치) */
  includeKeywords: readonly string[];
  /** 오분류 방지용 제외 키워드 목록 (하나라도 일치하면 해당 규칙 추천 차단) */
  excludeKeywords: readonly string[];
  /** 특정 결제수단 조건이 필요한 경우에만 true (현금영수증은 현금·계좌이체·선불 결제 전용) */
  requiresCashReceiptPayment?: boolean;
}

export interface RecentTaxTaggedTransaction {
  merchant?: string | null;
  memo?: string | null;
  tags?: ReadonlyArray<string>;
}

export interface TaxTagRecommendation {
  tag: RecommendableTaxTagName;
  label: string;
  icon: string;
  ratePercent: number;
  source: 'keyword' | 'history';
  matchedKeyword: string;
  reason: string;
}

export interface RecommendTaxTagsInput {
  merchant?: string | null;
  memo?: string | null;
  paymentMethodName?: string | null;
  selectedTags?: ReadonlyArray<TaxDeductionTagName>;
  dismissedTags?: ReadonlyArray<TaxDeductionTagName>;
  recentTransactions?: ReadonlyArray<RecentTaxTaggedTransaction>;
}

/**
 * 메모·상호 키워드 기반 연말정산 공제 태그 추천 규칙.
 * 대형마트·OTT 구독·미발급 문구 등 흔한 오분류 패턴은 excludeKeywords로 차단한다.
 */
export const TAX_TAG_KEYWORD_RULES: ReadonlyArray<TaxTagKeywordRule> = [
  {
    tag: '전통시장',
    includeKeywords: [
      '전통시장',
      '재래시장',
      '중앙시장',
      '오일장',
      '5일장',
      '상설시장',
      '수산시장',
      '농산물시장',
      '도매시장',
      '야시장',
      '민속시장',
      '청과시장',
      '광장시장',
      '남대문시장',
      '망원시장',
      '통인시장',
      '모란시장',
      '시장',
    ],
    excludeKeywords: [
      '대형마트',
      '이마트',
      '홈플러스',
      '롯데마트',
      '코스트코',
      '트레이더스',
      '쿠팡',
      '마켓컬리',
      '컬리',
      '주식시장',
      '벼룩시장',
      '중고시장',
      '시장조사',
    ],
  },
  {
    tag: '도서공연',
    includeKeywords: [
      '교보문고',
      '영풍문고',
      '알라딘',
      '예스24',
      'yes24',
      '리디',
      '밀리의서재',
      '서점',
      '도서',
      '책방',
      '문고',
      '공연',
      '뮤지컬',
      '연극',
      '콘서트',
      '오페라',
      '클래식',
      '예술의전당',
      '세종문화회관',
      '인터파크티켓',
      '멜론티켓',
      '티켓링크',
      '박물관',
      '미술관',
      '전시회',
      '전시관',
      '국립중앙박물관',
      '아트센터',
    ],
    excludeKeywords: [
      '넷플릭스',
      '유튜브',
      '디즈니',
      '티빙',
      '웨이브',
      '쿠팡플레이',
      '왓챠',
      '스포티파이',
      '멜론스트리밍',
      '애플뮤직',
      '구독',
      '멤버십',
      'ott',
    ],
  },
  {
    tag: CASH_RECEIPT_TAG,
    includeKeywords: [
      '현금영수증',
      '현영',
      '지출증빙',
      '소득공제용',
      '영수증발급',
    ],
    excludeKeywords: [
      '미발급',
      '현금영수증안',
      '현영안',
      '영수증없',
      '영수증미발급',
    ],
    requiresCashReceiptPayment: true,
  },
];

function normalizeText(value?: string | null): string {
  if (!value) return '';
  return value.toLowerCase().replace(/\s+/g, '');
}

function getTagDisplayMeta(tag: RecommendableTaxTagName): {
  label: string;
  icon: string;
  ratePercent: number;
} {
  if (tag === CASH_RECEIPT_TAG) {
    return {
      label: CASH_RECEIPT_TAG_META.label,
      icon: CASH_RECEIPT_TAG_META.icon,
      ratePercent: CASH_RECEIPT_TAG_META.ratePercent,
    };
  }
  const meta = TAX_DEDUCTION_TAGS.find((item) => item.tag === tag);
  return {
    label: meta?.label ?? tag,
    icon: meta?.icon ?? '🏷️',
    ratePercent: meta?.ratePercent ?? 0,
  };
}

/**
 * 거래 입력 시 상호명·메모 키워드와 최근 거래 이력을 바탕으로
 * 적용할 만한 연말정산 공제 태그(#전통시장·#도서공연·#현금영수증)를 추천한다.
 */
export function recommendTaxDeductionTags(
  input: RecommendTaxTagsInput,
): TaxTagRecommendation[] {
  const normalizedCombined = normalizeText(`${input.merchant ?? ''} ${input.memo ?? ''}`);
  if (!normalizedCombined) {
    return [];
  }

  const selectedSet = new Set<string>(input.selectedTags ?? []);
  const dismissedSet = new Set<string>(input.dismissedTags ?? []);
  const canRecommendCashReceipt = isCashReceiptEligiblePayment(input.paymentMethodName);

  const recommendations: TaxTagRecommendation[] = [];
  const recommendedTags = new Set<RecommendableTaxTagName>();

  // 1) 기본 키워드 규칙 매칭
  for (const rule of TAX_TAG_KEYWORD_RULES) {
    if (selectedSet.has(rule.tag) || dismissedSet.has(rule.tag)) {
      continue;
    }
    if (rule.requiresCashReceiptPayment && !canRecommendCashReceipt) {
      continue;
    }

    const excluded = rule.excludeKeywords.some((kw) =>
      normalizedCombined.includes(normalizeText(kw)),
    );
    if (excluded) {
      continue;
    }

    const matchedKeyword = rule.includeKeywords.find((kw) =>
      normalizedCombined.includes(normalizeText(kw)),
    );
    if (!matchedKeyword) {
      continue;
    }

    const display = getTagDisplayMeta(rule.tag);
    recommendations.push({
      tag: rule.tag,
      label: display.label,
      icon: display.icon,
      ratePercent: display.ratePercent,
      source: 'keyword',
      matchedKeyword,
      reason: `키워드 "${matchedKeyword}" 감지`,
    });
    recommendedTags.add(rule.tag);
  }

  // 2) 최근 거래 이력 기반 추천 (상호명 2글자 이상 일치 시 이전 공제 태그 제안)
  const normalizedMerchant = normalizeText(input.merchant);
  if (normalizedMerchant.length >= 2 && input.recentTransactions?.length) {
    for (const tx of input.recentTransactions) {
      const txMerchant = normalizeText(tx.merchant);
      if (txMerchant.length < 2) continue;

      const isMerchantMatch =
        txMerchant === normalizedMerchant ||
        (normalizedMerchant.length >= 3 && txMerchant.includes(normalizedMerchant)) ||
        (txMerchant.length >= 3 && normalizedMerchant.includes(txMerchant));
      if (!isMerchantMatch) continue;

      const txTaxTags = extractTaxDeductionTags(tx.tags ?? []).filter(
        (tag): tag is RecommendableTaxTagName => tag !== '미발급확정',
      );
      for (const tag of txTaxTags) {
        if (
          recommendedTags.has(tag) ||
          selectedSet.has(tag) ||
          dismissedSet.has(tag)
        ) {
          continue;
        }
        if (tag === CASH_RECEIPT_TAG && !canRecommendCashReceipt) {
          continue;
        }

        const display = getTagDisplayMeta(tag);
        const sourceMerchant = tx.merchant?.trim() || input.merchant?.trim() || '';
        recommendations.push({
          tag,
          label: display.label,
          icon: display.icon,
          ratePercent: display.ratePercent,
          source: 'history',
          matchedKeyword: sourceMerchant,
          reason: `이전 "${sourceMerchant}" 거래 기록`,
        });
        recommendedTags.add(tag);
      }
    }
  }

  return recommendations;
}
