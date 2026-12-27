import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";

import {
  computeDeficitResponse,
  type DeficitResponseInput,
} from "@/lib/services/deficit-response";

function baseInput(
  overrides: Partial<DeficitResponseInput> = {},
): DeficitResponseInput {
  return {
    income: new Decimal(3_000_000),
    netExpense: new Decimal(3_500_000),
    budgets: null,
    categoryComparisons: [],
    fixedExpense: new Decimal(1_200_000),
    variableExpense: new Decimal(2_300_000),
    recurringItems: [],
    ...overrides,
  };
}

describe("computeDeficitResponse", () => {
  describe("적자 판정 (실소비 기준)", () => {
    it("수입이 실소비보다 적으면 적자 상태와 적자액을 반환한다", () => {
      const result = computeDeficitResponse(baseInput());

      expect(result.isDeficit).toBe(true);
      expect(result.deficit.toFixed()).toBe("500000");
      expect(result.skippedReason).toBeNull();
    });

    it("수입과 실소비가 같으면 적자 0원 및 NO_DEFICIT 사유를 반환한다", () => {
      const result = computeDeficitResponse(
        baseInput({ netExpense: new Decimal(3_000_000) }),
      );

      expect(result.isDeficit).toBe(false);
      expect(result.deficit.toFixed()).toBe("0");
      expect(result.skippedReason).toBe("NO_DEFICIT");
    });

    it("결제 총액이 수입을 초과해도 정산 차감 후 실소비가 수입 이하이면 흑자로 판정한다", () => {
      const result = computeDeficitResponse(
        baseInput({
          income: new Decimal(3_000_000),
          // 예: 결제 총액 3,600,000 − 정산 입금 800,000 = 실소비 2,800,000
          netExpense: new Decimal(2_800_000),
          fixedExpense: new Decimal(1_600_000),
          variableExpense: new Decimal(2_000_000),
        }),
      );

      expect(result.isDeficit).toBe(false);
      expect(result.deficit.toFixed()).toBe("0");
      expect(result.skippedReason).toBe("NO_DEFICIT");
      expect(result.fixedExpense.grossExpenseTotal.toFixed()).toBe("3600000");
    });
  });

  describe("예산 초과 (budgetOverruns)", () => {
    it("budgets가 null이면 NO_DATA 사유로 건너뛴다", () => {
      const result = computeDeficitResponse(baseInput({ budgets: null }));

      expect(result.budgetOverruns.items).toEqual([]);
      expect(result.budgetOverruns.skippedInvalidCount).toBe(0);
      expect(result.budgetOverruns.skippedReason).toBe("NO_DATA");
    });

    it("budgets가 빈 배열이면 NO_DATA 사유로 건너뛴다", () => {
      const result = computeDeficitResponse(baseInput({ budgets: [] }));

      expect(result.budgetOverruns.items).toEqual([]);
      expect(result.budgetOverruns.skippedReason).toBe("NO_DATA");
    });

    it("초과 항목이 없으면(spent === budget 경계 포함) NO_OVERRUN을 반환한다", () => {
      const result = computeDeficitResponse(
        baseInput({
          budgets: [
            {
              categoryKey: "식비",
              budget: new Decimal(500_000),
              spent: new Decimal(500_000),
            },
            {
              categoryKey: "교통",
              budget: new Decimal(200_000),
              spent: new Decimal(150_000),
            },
          ],
        }),
      );

      expect(result.budgetOverruns.items).toEqual([]);
      expect(result.budgetOverruns.skippedReason).toBe("NO_OVERRUN");
    });

    it("초과 항목만 overrun 내림차순으로 정렬하고 사용률을 소수 2자리로 계산한다", () => {
      const result = computeDeficitResponse(
        baseInput({
          budgets: [
            {
              categoryKey: "쇼핑",
              budget: new Decimal(300_000),
              spent: new Decimal(400_000),
            },
            {
              categoryKey: "식비",
              budget: new Decimal(500_000),
              spent: new Decimal(750_000),
            },
            {
              categoryKey: "교통",
              budget: new Decimal(200_000),
              spent: new Decimal(180_000),
            },
          ],
        }),
      );

      expect(result.budgetOverruns.skippedReason).toBeNull();
      expect(result.budgetOverruns.items.map((item) => item.categoryKey)).toEqual([
        "식비",
        "쇼핑",
      ]);
      expect(result.budgetOverruns.items[0].overrun.toFixed()).toBe("250000");
      expect(result.budgetOverruns.items[0].usageRatePercent.toFixed(2)).toBe(
        "150.00",
      );
      expect(result.budgetOverruns.items[1].overrun.toFixed()).toBe("100000");
      expect(result.budgetOverruns.items[1].usageRatePercent.toFixed(2)).toBe(
        "133.33",
      );
    });

    it("예산이 0원 이하인 행은 제외해 0으로 나누기를 방지하고 건수를 기록한다", () => {
      const result = computeDeficitResponse(
        baseInput({
          budgets: [
            {
              categoryKey: "기타",
              budget: new Decimal(0),
              spent: new Decimal(100_000),
            },
            {
              categoryKey: "오류",
              budget: new Decimal(-10_000),
              spent: new Decimal(50_000),
            },
          ],
        }),
      );

      expect(result.budgetOverruns.items).toEqual([]);
      expect(result.budgetOverruns.skippedInvalidCount).toBe(2);
      expect(result.budgetOverruns.skippedReason).toBe("NO_VALID_BUDGET");
    });
  });

  describe("직전 3개월 평균 대비 증가 상위 N개 (topIncreases)", () => {
    it("기본 topN=3으로 증가액 상위 3개만 반환하고 감소·동일 항목은 제외한다", () => {
      const result = computeDeficitResponse(
        baseInput({
          categoryComparisons: [
            {
              categoryKey: "교통",
              current: new Decimal(100_000),
              prev3MonthsTotal: new Decimal(300_000), // 평균 100,000 (동일)
            },
            {
              categoryKey: "식비",
              current: new Decimal(600_000),
              prev3MonthsTotal: new Decimal(900_000), // 평균 300,000 (+300,000)
            },
            {
              categoryKey: "생활",
              current: new Decimal(250_000),
              prev3MonthsTotal: new Decimal(300_000), // 평균 100,000 (+150,000)
            },
            {
              categoryKey: "문화",
              current: new Decimal(180_000),
              prev3MonthsTotal: new Decimal(240_000), // 평균 80,000 (+100,000)
            },
            {
              categoryKey: "데이트",
              current: new Decimal(450_000),
              prev3MonthsTotal: new Decimal(600_000), // 평균 200,000 (+250,000)
            },
            {
              categoryKey: "주거",
              current: new Decimal(500_000),
              prev3MonthsTotal: new Decimal(1_800_000), // 평균 600,000 (-100,000)
            },
          ],
        }),
      );

      expect(result.topIncreases.topN).toBe(3);
      expect(result.topIncreases.items.map((item) => item.categoryKey)).toEqual([
        "식비",
        "데이트",
        "생활",
      ]);
      expect(result.topIncreases.items[0].changeRatePercent?.toFixed(2)).toBe(
        "100.00",
      );
      expect(result.topIncreases.items[0].isNew).toBe(false);
    });

    it("커스텀 topN과 topN<=0 경계를 처리한다", () => {
      const comparisons = [
        {
          categoryKey: "식비",
          current: new Decimal(500_000),
          prev3MonthsTotal: new Decimal(600_000),
        },
        {
          categoryKey: "문화",
          current: new Decimal(300_000),
          prev3MonthsTotal: new Decimal(300_000),
        },
        {
          categoryKey: "교통",
          current: new Decimal(250_000),
          prev3MonthsTotal: new Decimal(300_000),
        },
      ];

      expect(
        computeDeficitResponse(
          baseInput({ categoryComparisons: comparisons, topN: 2 }),
        ).topIncreases.items.map((i) => i.categoryKey),
      ).toEqual(["식비", "문화"]);

      expect(
        computeDeficitResponse(
          baseInput({ categoryComparisons: comparisons, topN: 0 }),
        ).topIncreases.items,
      ).toEqual([]);

      expect(
        computeDeficitResponse(
          baseInput({ categoryComparisons: comparisons, topN: -3 }),
        ).topIncreases.topN,
      ).toBe(0);
    });

    it("직전 3개월 평균이 0원인 신규 지출은 changeRatePercent=null, isNew=true로 처리한다", () => {
      const result = computeDeficitResponse(
        baseInput({
          categoryComparisons: [
            {
              categoryKey: "여행",
              current: new Decimal(400_000),
              prev3MonthsTotal: new Decimal(0),
            },
          ],
        }),
      );

      expect(result.topIncreases.items).toHaveLength(1);
      expect(result.topIncreases.items[0].avg3m.toFixed()).toBe("0");
      expect(result.topIncreases.items[0].delta.toFixed()).toBe("400000");
      expect(result.topIncreases.items[0].changeRatePercent).toBeNull();
      expect(result.topIncreases.items[0].isNew).toBe(true);
    });

    it("모든 카테고리의 직전 3개월 이력이 없으면 NaN 없이 모두 신규 지출로 처리한다", () => {
      const result = computeDeficitResponse(
        baseInput({
          categoryComparisons: [
            {
              categoryKey: "식비",
              current: new Decimal(200_000),
              prev3MonthsTotal: new Decimal(0),
            },
            {
              categoryKey: "교통",
              current: new Decimal(100_000),
              prev3MonthsTotal: new Decimal(0),
            },
          ],
        }),
      );

      expect(result.topIncreases.items).toHaveLength(2);
      expect(result.topIncreases.items.every((item) => item.isNew)).toBe(true);
      expect(
        result.topIncreases.items.every((item) => item.changeRatePercent === null),
      ).toBe(true);
    });

    it("증가액이 동률이면 카테고리 키 오름차순으로 안정 정렬한다", () => {
      const result = computeDeficitResponse(
        baseInput({
          categoryComparisons: [
            {
              categoryKey: "취미",
              current: new Decimal(200_000),
              prev3MonthsTotal: new Decimal(300_000),
            },
            {
              categoryKey: "교통",
              current: new Decimal(200_000),
              prev3MonthsTotal: new Decimal(300_000),
            },
          ],
        }),
      );

      expect(result.topIncreases.items.map((item) => item.categoryKey)).toEqual([
        "교통",
        "취미",
      ]);
    });

    it("원본 입력 배열 순서를 변경하지 않는다", () => {
      const comparisons = [
        {
          categoryKey: "교통",
          current: new Decimal(200_000),
          prev3MonthsTotal: new Decimal(300_000),
        },
        {
          categoryKey: "식비",
          current: new Decimal(500_000),
          prev3MonthsTotal: new Decimal(300_000),
        },
      ];
      const beforeKeys = comparisons.map((row) => row.categoryKey);

      computeDeficitResponse(baseInput({ categoryComparisons: comparisons }));

      expect(comparisons.map((row) => row.categoryKey)).toEqual(beforeKeys);
    });
  });

  describe("고정비 비중 (fixedExpense)", () => {
    it("고정비·변동비 합계와 비중을 계산하고 불변식을 보장한다", () => {
      const result = computeDeficitResponse(
        baseInput({
          fixedExpense: new Decimal(1_000_000),
          variableExpense: new Decimal(2_000_000),
        }),
      );

      expect(result.fixedExpense.fixedTotal.toFixed()).toBe("1000000");
      expect(result.fixedExpense.variableTotal.toFixed()).toBe("2000000");
      expect(result.fixedExpense.grossExpenseTotal.toFixed()).toBe("3000000");
      expect(result.fixedExpense.fixedRatioPercent?.toFixed(2)).toBe("33.33");
    });

    it("총 지출이 0원이면 고정비 비중은 null이다", () => {
      const result = computeDeficitResponse(
        baseInput({
          fixedExpense: new Decimal(0),
          variableExpense: new Decimal(0),
        }),
      );

      expect(result.fixedExpense.grossExpenseTotal.toFixed()).toBe("0");
      expect(result.fixedExpense.fixedRatioPercent).toBeNull();
    });

    it("100% 고정비와 100% 변동비 경계를 정확히 계산한다", () => {
      const allFixed = computeDeficitResponse(
        baseInput({
          fixedExpense: new Decimal(500_000),
          variableExpense: new Decimal(0),
        }),
      );
      expect(allFixed.fixedExpense.fixedRatioPercent?.toFixed(2)).toBe("100.00");

      const allVariable = computeDeficitResponse(
        baseInput({
          fixedExpense: new Decimal(0),
          variableExpense: new Decimal(500_000),
        }),
      );
      expect(allVariable.fixedExpense.fixedRatioPercent?.toFixed(2)).toBe("0.00");
    });

    it("비정상 음수 입력은 0원으로 방어한다", () => {
      const result = computeDeficitResponse(
        baseInput({
          fixedExpense: new Decimal(-100_000),
          variableExpense: new Decimal(400_000),
        }),
      );

      expect(result.fixedExpense.fixedTotal.toFixed()).toBe("0");
      expect(result.fixedExpense.grossExpenseTotal.toFixed()).toBe("400000");
      expect(result.fixedExpense.fixedRatioPercent?.toFixed(2)).toBe("0.00");
    });
  });

  describe("구독 목록 (subscriptions)", () => {
    it("활성 지출 중 문화/구독(또는 최상위 구독)만 포함한다", () => {
      const result = computeDeficitResponse(
        baseInput({
          recurringItems: [
            {
              id: 1,
              name: "넷플릭스",
              amount: new Decimal(17_000),
              type: "expense",
              isActive: true,
              categoryName: "구독",
              parentCategoryName: "문화",
              frequency: "monthly",
            },
            {
              id: 2,
              name: "최상위 구독",
              amount: new Decimal(9_900),
              type: "expense",
              isActive: true,
              categoryName: "구독",
              parentCategoryName: null,
              frequency: "monthly",
            },
            {
              id: 3,
              name: "비활성 구독",
              amount: new Decimal(15_000),
              type: "expense",
              isActive: false,
              categoryName: "구독",
              parentCategoryName: "문화",
              frequency: "monthly",
            },
            {
              id: 4,
              name: "월급",
              amount: new Decimal(3_000_000),
              type: "income",
              isActive: true,
              categoryName: "구독",
              parentCategoryName: "문화",
              frequency: "monthly",
            },
            {
              id: 5,
              name: "내부이체",
              amount: new Decimal(500_000),
              type: "transfer",
              isActive: true,
              categoryName: "구독",
              parentCategoryName: "문화",
              frequency: "monthly",
            },
            {
              id: 6,
              name: "다른 부모 구독",
              amount: new Decimal(12_000),
              type: "expense",
              isActive: true,
              categoryName: "구독",
              parentCategoryName: "생활",
              frequency: "monthly",
            },
            {
              id: 7,
              name: "통신비",
              amount: new Decimal(50_000),
              type: "expense",
              isActive: true,
              categoryName: "통신비",
              parentCategoryName: "생활",
              frequency: "monthly",
            },
            {
              id: 8,
              name: "0원 구독",
              amount: new Decimal(0),
              type: "expense",
              isActive: true,
              categoryName: "구독",
              parentCategoryName: "문화",
              frequency: "monthly",
            },
          ],
        }),
      );

      expect(result.subscriptions.items.map((item) => item.name)).toEqual([
        "넷플릭스",
        "최상위 구독",
      ]);
      expect(result.subscriptions.monthlyTotal.toFixed()).toBe("26900");
    });

    it("월 환산 금액 내림차순, 동률 시 이름 오름차순으로 정렬한다", () => {
      const result = computeDeficitResponse(
        baseInput({
          recurringItems: [
            {
              id: 1,
              name: "유튜브",
              amount: new Decimal(14_900),
              type: "expense",
              isActive: true,
              categoryName: "구독",
              parentCategoryName: "문화",
              frequency: "monthly",
            },
            {
              id: 2,
              name: "구글원",
              amount: new Decimal(14_900),
              type: "expense",
              isActive: true,
              categoryName: "구독",
              parentCategoryName: "문화",
              frequency: "monthly",
            },
            {
              id: 3,
              name: "넷플릭스",
              amount: new Decimal(17_000),
              type: "expense",
              isActive: true,
              categoryName: "구독",
              parentCategoryName: "문화",
              frequency: "monthly",
            },
          ],
        }),
      );

      expect(result.subscriptions.items.map((item) => item.name)).toEqual([
        "넷플릭스",
        "구글원",
        "유튜브",
      ]);
      expect(result.subscriptions.monthlyTotal.toFixed()).toBe("46800");
    });

    it("구독 항목이 없으면 빈 목록과 합계 0원을 반환한다", () => {
      const result = computeDeficitResponse(baseInput({ recurringItems: [] }));

      expect(result.subscriptions.items).toEqual([]);
      expect(result.subscriptions.monthlyTotal.toFixed()).toBe("0");
      expect(result.subscriptions.skippedUnsupportedCount).toBe(0);
    });

    it("연간(yearly) 주기는 월 환산(÷12)하고 미지원 주기는 건수를 기록해 제외한다", () => {
      const result = computeDeficitResponse(
        baseInput({
          recurringItems: [
            {
              id: 1,
              name: "연간 클라우드",
              amount: new Decimal(120_000),
              type: "expense",
              isActive: true,
              categoryName: "구독",
              parentCategoryName: "문화",
              frequency: "yearly",
            },
            {
              id: 2,
              name: "주간 매거진",
              amount: new Decimal(3_000),
              type: "expense",
              isActive: true,
              categoryName: "구독",
              parentCategoryName: "문화",
              frequency: "weekly",
            },
          ],
        }),
      );

      expect(result.subscriptions.items).toHaveLength(1);
      expect(result.subscriptions.items[0].isAnnualized).toBe(true);
      expect(result.subscriptions.items[0].monthlyAmount.toFixed(2)).toBe(
        "10000.00",
      );
      expect(result.subscriptions.monthlyTotal.toFixed(2)).toBe("10000.00");
      expect(result.subscriptions.skippedUnsupportedCount).toBe(1);
    });
  });

  describe("Decimal 정밀도", () => {
    it("소수 금액을 부동소수점 오차 없이 계산한다", () => {
      const result = computeDeficitResponse({
        income: new Decimal("1000000.10"),
        netExpense: new Decimal("1000000.35"),
        budgets: [
          {
            categoryKey: "식비",
            budget: new Decimal("100.10"),
            spent: new Decimal("100.35"),
          },
        ],
        categoryComparisons: [
          {
            categoryKey: "식비",
            current: new Decimal("100.55"),
            prev3MonthsTotal: new Decimal("100.00"), // 평균 33.33, delta 67.22
          },
        ],
        fixedExpense: new Decimal("100.15"),
        variableExpense: new Decimal("200.30"),
        recurringItems: [
          {
            id: 1,
            name: "테스트 구독",
            amount: new Decimal("10.10"),
            type: "expense",
            isActive: true,
            categoryName: "구독",
            parentCategoryName: "문화",
            frequency: "monthly",
          },
          {
            id: 2,
            name: "테스트 연간",
            amount: new Decimal("100.00"), // ÷12 = 8.33
            type: "expense",
            isActive: true,
            categoryName: "구독",
            parentCategoryName: "문화",
            frequency: "yearly",
          },
        ],
      });

      expect(result.deficit.toFixed(2)).toBe("0.25");
      expect(result.budgetOverruns.items[0].overrun.toFixed(2)).toBe("0.25");
      expect(result.topIncreases.items[0].avg3m.toFixed(2)).toBe("33.33");
      expect(result.topIncreases.items[0].delta.toFixed(2)).toBe("67.22");
      expect(result.fixedExpense.grossExpenseTotal.toFixed(2)).toBe("300.45");
      expect(result.fixedExpense.fixedRatioPercent?.toFixed(2)).toBe("33.33");
      expect(result.subscriptions.monthlyTotal.toFixed(2)).toBe("18.43");
    });
  });
});
