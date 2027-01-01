import { describe, expect, it } from 'vitest';

import {
  CASH_RECEIPT_TAG,
  CASH_RECEIPT_UNISSUED_TAG,
} from '@/lib/utils/tax-deduction-tags';
import { recommendTaxDeductionTags } from '@/lib/utils/tax-tag-recommendations';

describe('recommendTaxDeductionTags', () => {
  it('전통시장 키워드를 감지해 #전통시장(40%)을 추천하고 대형마트·온라인몰은 제외한다', () => {
    const matched = recommendTaxDeductionTags({
      merchant: '망원시장 떡볶이',
      paymentMethodName: '카드',
    });
    expect(matched).toHaveLength(1);
    expect(matched[0]).toMatchObject({
      tag: '전통시장',
      ratePercent: 40,
      source: 'keyword',
    });

    // 대형마트·온라인몰·비관련 키워드는 오분류 방지를 위해 추천하지 않는다.
    for (const merchant of ['이마트 시장보기', '마켓컬리 장보기', '쿠팡 로켓프레시', '주식시장 세미나']) {
      expect(
        recommendTaxDeductionTags({ merchant, paymentMethodName: '카드' }),
      ).toEqual([]);
    }
  });

  it('도서·공연·박물관 키워드를 대소문자·공백 무시로 감지하고 OTT·구독은 제외한다', () => {
    const yes24 = recommendTaxDeductionTags({
      merchant: 'YES 24 도서 구매',
      paymentMethodName: '카드',
    });
    expect(yes24).toHaveLength(1);
    expect(yes24[0]).toMatchObject({
      tag: '도서공연',
      ratePercent: 30,
      source: 'keyword',
    });

    const museum = recommendTaxDeductionTags({
      merchant: '주말 나들이',
      memo: '국립중앙박물관 특별전',
      paymentMethodName: '카드',
    });
    expect(museum.map((r) => r.tag)).toEqual(['도서공연']);

    for (const text of ['넷플릭스 구독', '유튜브 프리미엄 멤버십', '티빙 OTT']) {
      expect(
        recommendTaxDeductionTags({ merchant: text, paymentMethodName: '카드' }),
      ).toEqual([]);
    }
  });

  it('현금영수증 키워드는 현금·계좌이체 결제에서만 추천하고 미발급 문구는 제외한다', () => {
    const cash = recommendTaxDeductionTags({
      merchant: '동네 미용실',
      memo: '현영 발급 완료',
      paymentMethodName: '현금',
    });
    expect(cash).toHaveLength(1);
    expect(cash[0]).toMatchObject({
      tag: CASH_RECEIPT_TAG,
      ratePercent: 30,
      source: 'keyword',
    });

    // 현금영수증 키워드는 선불(네이버페이·상품권·지역화폐) 결제에서도 추천한다.
    for (const prepaid of ['네이버페이', '상품권', '지역화폐']) {
      expect(
        recommendTaxDeductionTags({
          merchant: '동네 카페',
          memo: '현금영수증 발급',
          paymentMethodName: prepaid,
        }).map((r) => r.tag),
      ).toEqual([CASH_RECEIPT_TAG]);
    }

    // 카드 결제에서는 현금영수증을 추천하지 않는다.
    expect(
      recommendTaxDeductionTags({
        merchant: '동네 미용실',
        memo: '현금영수증',
        paymentMethodName: '카드',
      }),
    ).toEqual([]);

    // 미발급 문구가 있으면 추천하지 않는다.
    expect(
      recommendTaxDeductionTags({
        merchant: '동네 미용실',
        memo: '현금영수증 미발급',
        paymentMethodName: '계좌이체',
      }),
    ).toEqual([]);
  });

  it('최근 거래 이력에서 동일 상호의 공제 태그를 학습해 추천한다', () => {
    const recentTransactions = [
      { merchant: '블루스퀘어', tags: ['도서공연', '선물'] },
      { merchant: '단골정육점', tags: ['전통시장'] },
      { merchant: '김선생 한의원', tags: [CASH_RECEIPT_TAG] },
      { merchant: '동네분식', tags: [CASH_RECEIPT_UNISSUED_TAG] },
    ];

    // 키워드가 없는 단골 상호 재입력 시 이전 거래 이력 기반 추천
    const theater = recommendTaxDeductionTags({
      merchant: '블루스퀘어',
      paymentMethodName: '카드',
      recentTransactions,
    });
    expect(theater).toHaveLength(1);
    expect(theater[0]).toMatchObject({
      tag: '도서공연',
      source: 'history',
    });

    const butcher = recommendTaxDeductionTags({
      merchant: '단골정육점',
      paymentMethodName: '카드',
      recentTransactions,
    });
    expect(butcher).toHaveLength(1);
    expect(butcher[0]).toMatchObject({
      tag: '전통시장',
      source: 'history',
    });

    // 현금영수증 이력도 현금·계좌이체에서만 추천되고 카드에서는 추천되지 않는다.
    const clinicCash = recommendTaxDeductionTags({
      merchant: '김선생 한의원',
      paymentMethodName: '계좌이체',
      recentTransactions,
    });
    expect(clinicCash.map((r) => r.tag)).toEqual([CASH_RECEIPT_TAG]);

    const clinicCard = recommendTaxDeductionTags({
      merchant: '김선생 한의원',
      paymentMethodName: '카드',
      recentTransactions,
    });
    expect(clinicCard).toEqual([]);

    // 미발급확정은 추천 대상이 아니다.
    expect(
      recommendTaxDeductionTags({
        merchant: '동네분식',
        paymentMethodName: '현금',
        recentTransactions,
      }),
    ).toEqual([]);
  });

  it('이미 선택된 태그나 사용자가 무시한 태그는 다시 추천하지 않는다', () => {
    expect(
      recommendTaxDeductionTags({
        merchant: '교보문고',
        paymentMethodName: '카드',
        selectedTags: ['도서공연'],
      }),
    ).toEqual([]);

    expect(
      recommendTaxDeductionTags({
        merchant: '교보문고',
        paymentMethodName: '카드',
        dismissedTags: ['도서공연'],
      }),
    ).toEqual([]);
  });
});
