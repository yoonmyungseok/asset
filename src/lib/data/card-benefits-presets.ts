import type { CardBenefitType } from "@/types/api";

export interface CardBenefitPresetItem {
  category: string;
  title: string;
  benefit_type: CardBenefitType;
  rate_or_amount: string;
  monthly_limit: string | null;
  min_spending: number | null;
  condition_text: string | null;
}

export interface CardBenefitPreset {
  /** Normalized card name keywords (all must match or any exact alias matches) */
  aliases: string[];
  benefits: CardBenefitPresetItem[];
}

export const CARD_BENEFIT_PRESETS: CardBenefitPreset[] = [
  {
    aliases: ["ONE(K-패스)", "케이뱅크 ONE 체크카드", "ONE 체크카드"],
    benefits: [
      {
        category: "대중교통",
        title: "K-패스 대중교통 환급",
        benefit_type: "cashback",
        rate_or_amount: "20~53% 환급",
        monthly_limit: "월 60회 한도",
        min_spending: 0,
        condition_text: "월 15회 이상 대중교통 이용 시 (일반 20%, 청년 30%, 저소득 53%)",
      },
      {
        category: "국내외 가맹점",
        title: "모두 다 캐시백 (선택형 ①)",
        benefit_type: "cashback",
        rate_or_amount: "오프 0.6% / 온 1.1%",
        monthly_limit: "한도 없음",
        min_spending: 0,
        condition_text: "온라인·오프라인 전 가맹점 기본 캐시백 (월별 혜택 변경 가능)",
      },
      {
        category: "생활/기타",
        title: "여기서 더 캐시백 (선택형 ②)",
        benefit_type: "cashback",
        rate_or_amount: "5% 캐시백",
        monthly_limit: null,
        min_spending: 0,
        condition_text: "커피·편의점·배달·통신 3사 건당 1만 원 이상 결제 시",
      },
      {
        category: "생활/기타",
        title: "369 캐시백 (선택형 ③)",
        benefit_type: "cashback",
        rate_or_amount: "3의 배수 회차 1,000원",
        monthly_limit: null,
        min_spending: 0,
        condition_text: "건당 1만 원 이상 결제 3·6·9회차마다 즉시 캐시백",
      },
    ],
  },
  {
    aliases: ["MY(K-패스)", "케이뱅크 MY 체크카드", "MY 체크카드"],
    benefits: [
      {
        category: "대중교통",
        title: "K-패스 대중교통 환급",
        benefit_type: "cashback",
        rate_or_amount: "20~53% 환급",
        monthly_limit: "월 60회 한도",
        min_spending: 0,
        condition_text: "월 15회 이상 대중교통 이용 시 정부 기준 환급",
      },
      {
        category: "대중교통",
        title: "대중교통 추가 캐시백",
        benefit_type: "cashback",
        rate_or_amount: "3,000원 캐시백",
        monthly_limit: "월 1회",
        min_spending: 300000,
        condition_text: "전월 실적 30만 원 이상 & 대중교통 월 5만 원 이상 이용 시",
      },
      {
        category: "생활/기타",
        title: "10대 생활영역 캐시백",
        benefit_type: "cashback",
        rate_or_amount: "건당 300~500원",
        monthly_limit: "일 5천 / 월 15만 원",
        min_spending: 0,
        condition_text: "편의점·카페·패스트푸드 등 건당 5천 원 이상 (무실적 300원, 전월 30만 이상 500원)",
      },
    ],
  },
  {
    aliases: ["KB국민은행 모니모 삼성체크카드", "모니모 삼성체크카드"],
    benefits: [
      {
        category: "국내 가맹점",
        title: "국내 가맹점 빅포인트 적립",
        benefit_type: "point",
        rate_or_amount: "0.3% 적립",
        monthly_limit: "적립 한도 없음",
        min_spending: 0,
        condition_text: "전월 실적 조건 없이 국내 가맹점 이용 시 삼성 빅포인트 적립",
      },
    ],
  },
  {
    aliases: ["토스뱅크 체크카드"],
    benefits: [
      {
        category: "생활/기타",
        title: "스위치 캐시백 (오프라인)",
        benefit_type: "cashback",
        rate_or_amount: "건당 100~500원",
        monthly_limit: "시즌 프로모션 한도",
        min_spending: 0,
        condition_text: "편의점·카페·마트·대중교통 등 (1만 원 이상 500원 / 미만 100원, 토스 앱에서 변경)",
      },
      {
        category: "온라인쇼핑",
        title: "스위치 캐시백 (온라인/간편결제)",
        benefit_type: "cashback",
        rate_or_amount: "영역별 캐시백",
        monthly_limit: "시즌 프로모션 한도",
        min_spending: 0,
        condition_text: "네이버페이·토스페이·배달앱 등 (오프라인/온라인/어디서나 중 선택)",
      },
      {
        category: "해외결제/ATM",
        title: "해외 결제·ATM 수수료 우대",
        benefit_type: "other",
        rate_or_amount: "수수료 면제/우대",
        monthly_limit: null,
        min_spending: 0,
        condition_text: "토스뱅크 외화통장 연계 시 해외 가맹점 결제 및 ATM 인출 우대",
      },
    ],
  },
  {
    aliases: ["현대카드ZERO Edition3(포인트형)", "현대카드 ZERO Edition3(포인트형)"],
    benefits: [
      {
        category: "국내외 가맹점",
        title: "국내외 가맹점 M포인트 적립",
        benefit_type: "point",
        rate_or_amount: "1.2% M포인트",
        monthly_limit: "적립 한도 없음",
        min_spending: 0,
        condition_text: "전월 실적·적립 한도 제한 없이 국내외 모든 가맹점 1.2% 적립",
      },
    ],
  },
  {
    aliases: ["(신) 쿠팡 와우 카드", "쿠팡 와우 카드"],
    benefits: [
      {
        category: "온라인쇼핑",
        title: "쿠팡·쿠팡이츠·쿠팡플레이 적립",
        benefit_type: "point",
        rate_or_amount: "최대 3.5% (기본2+프로모션1.5%)",
        monthly_limit: "월 35,000원",
        min_spending: 0,
        condition_text: "쿠팡캐시 자동 적립 (전월 실적 조건 없음)",
      },
      {
        category: "국내외 가맹점",
        title: "쿠팡 외 일반 가맹점 적립",
        benefit_type: "point",
        rate_or_amount: "최대 1% (기본0.2+프로모션0.8%)",
        monthly_limit: "월 10,000원",
        min_spending: 0,
        condition_text: "국내외 일반 가맹점 결제 시 쿠팡캐시 적립",
      },
      {
        category: "카페/편의점/해외",
        title: "카페·편의점·해외 추가 적립",
        benefit_type: "point",
        rate_or_amount: "각 영역 +1% 추가",
        monthly_limit: "영역별 월 10,000원",
        min_spending: 0,
        condition_text: "기본 1%와 중복 적용 시 최대 2% 적립 (오프라인 편의점 4사, 커피/음료, 해외)",
      },
    ],
  },
  {
    aliases: ["프렌즈 체크카드", "카카오뱅크 프렌즈 체크카드"],
    benefits: [
      {
        category: "국내외 가맹점",
        title: "기본 캐시백 (주말·공휴일 2배)",
        benefit_type: "cashback",
        rate_or_amount: "평일 0.2% / 주말 0.4%",
        monthly_limit: "한도 없음",
        min_spending: 0,
        condition_text: "전월 실적 조건 없이 국내외 가맹점 기본 캐시백 (다음 달 10일 입금)",
      },
      {
        category: "생활/기타",
        title: "일상·쇼핑·주유 추가 캐시백 프로모션",
        benefit_type: "cashback",
        rate_or_amount: "영역별 정액 캐시백",
        monthly_limit: "월 최대 29,000원",
        min_spending: 300000,
        condition_text: "전월 30만 원 이상 시 배민·GS25·커피·다이소·쿠팡·GS칼텍스·통신 등 추가 캐시백",
      },
    ],
  },
  {
    aliases: ["나라사랑카드", "IBK 나라사랑카드", "IBK기업은행 나라사랑카드"],
    benefits: [
      {
        category: "생활/기타",
        title: "군마트(PX) & 메가MGC커피 할인",
        benefit_type: "discount",
        rate_or_amount: "PX 최대 50% / 메가 20~30%",
        monthly_limit: null,
        min_spending: 0,
        condition_text: "무실적 이용 가능 (메가오더 평일 20%, 주말 30% 청구할인)",
      },
      {
        category: "대중교통/편의점",
        title: "대중교통·편의점·영화 할인",
        benefit_type: "discount",
        rate_or_amount: "청구 할인",
        monthly_limit: null,
        min_spending: 80000,
        condition_text: "전월 실적 8만 원 이상 시 GS25·CU·이마트24, 대중교통, CGV 등 할인",
      },
      {
        category: "온라인쇼핑/배달",
        title: "네이버페이·쿠팡·배달의민족 할인/적립",
        benefit_type: "discount",
        rate_or_amount: "10% 할인/적립",
        monthly_limit: "네이버페이 월 1만 원 등",
        min_spending: 250000,
        condition_text: "전월 실적 25만 원 이상 시 (신규 발급 익월 말까지 실적 유예)",
      },
    ],
  },
  {
    aliases: ["Npay 우리체크카드", "네이버페이 우리체크카드", "Npay 우리 체크카드"],
    benefits: [
      {
        category: "국내외 가맹점",
        title: "네이버페이 포인트 기본 + 추가 적립",
        benefit_type: "point",
        rate_or_amount: "국내 최대 1.3% (해외 0.5%)",
        monthly_limit: "월 최대 10,000P",
        min_spending: 0,
        condition_text: "기본 0.5% + 국내 0.8% 추가 적립 프로모션 (전월 실적 조건 없음)",
      },
      {
        category: "해외결제/ATM",
        title: "해외 결제·ATM 수수료 면제",
        benefit_type: "other",
        rate_or_amount: "건당 $0.5 / $3 면제",
        monthly_limit: null,
        min_spending: 0,
        condition_text: "우리카드 해외 결제 수수료 및 ATM 인출 수수료 면제 (브랜드 수수료 별도)",
      },
    ],
  },
];

function normalizeCardName(name: string): string {
  return name.toLowerCase().replace(/[\s()\-_]/g, "");
}

export function findCardBenefitPreset(cardName: string): CardBenefitPresetItem[] | null {
  const normalizedTarget = normalizeCardName(cardName);
  for (const preset of CARD_BENEFIT_PRESETS) {
    for (const alias of preset.aliases) {
      const normalizedAlias = normalizeCardName(alias);
      if (normalizedTarget === normalizedAlias || normalizedTarget.includes(normalizedAlias)) {
        return preset.benefits;
      }
    }
  }
  return null;
}
