import { describe, expect, it } from "vitest";

import {
  buildCategoryPathKey,
  collectPathGovernedLeaves,
  computeTaxCardScenario,
  resolveBaseLimit,
  resolveTransactionDeductionCode,
  type TaxBaseLimitRow,
  type TaxMappingRule,
} from "@/lib/services/tax-card-tracker";
import Decimal from "decimal.js";

describe("buildCategoryPathKey", () => {
  it("부모가 있으면 부모/잎 경로를 반환한다", () => {
    expect(buildCategoryPathKey({ name: "대중교통", parent: { name: "교통" } })).toBe(
      "교통/대중교통",
    );
  });

  it("부모가 없으면 잎 이름을 그대로 반환한다", () => {
    expect(buildCategoryPathKey({ name: "반환예정", parent: null })).toBe("반환예정");
    expect(buildCategoryPathKey({ name: "반환예정" })).toBe("반환예정");
  });

  it("동명 잎을 부모 경로로 구분한다", () => {
    expect(buildCategoryPathKey({ name: "문화", parent: { name: "데이트" } })).toBe(
      "데이트/문화",
    );
    expect(buildCategoryPathKey({ name: "문화", parent: null })).toBe("문화");
  });
});

describe("collectPathGovernedLeaves", () => {
  it("부모/잎 형태의 category_path 규칙에서 잎 이름만 수집한다", () => {
    const rules: TaxMappingRule[] = [
      { source_kind: "category_path", source_value: "주거/월세", deduction_code: "EXCLUDED", priority: 100 },
      { source_kind: "category_path", source_value: "교통/대중교통", deduction_code: "TRANSIT", priority: 40 },
      { source_kind: "category_path", source_value: "반환예정", deduction_code: "EXCLUDED", priority: 100 },
      { source_kind: "category", source_value: "보험", deduction_code: "EXCLUDED", priority: 100 },
    ];
    expect([...collectPathGovernedLeaves(rules)].sort()).toEqual(["대중교통", "월세"]);
  });
});

describe("resolveTransactionDeductionCode", () => {
  const rules: TaxMappingRule[] = [
    { source_kind: "card_type", source_value: "credit", deduction_code: "CREDIT", priority: 10 },
    { source_kind: "category", source_value: "월세", deduction_code: "EXCLUDED", priority: 100 },
    { source_kind: "category_path", source_value: "주거/월세", deduction_code: "EXCLUDED", priority: 100 },
    { source_kind: "category", source_value: "대중교통", deduction_code: "TRANSIT", priority: 30 },
    { source_kind: "category_path", source_value: "교통/대중교통", deduction_code: "TRANSIT", priority: 40 },
    { source_kind: "category_path", source_value: "생활/기타", deduction_code: "EXCLUDED", priority: 100 },
  ];

  it("category_path로 관리되는 잎 이름이 다른 부모 아래 있으면 leaf fallback을 막는다", () => {
    expect(
      resolveTransactionDeductionCode(
        {
          type: "expense",
          category: { name: "월세", parent: { name: "주거" } },
          card: { card_type: "credit" },
          tags: [],
        },
        rules,
      ),
    ).toBe("EXCLUDED");

    expect(
      resolveTransactionDeductionCode(
        {
          type: "expense",
          category: { name: "월세", parent: { name: "데이트" } },
          card: { card_type: "credit" },
          tags: [],
        },
        rules,
      ),
    ).toBe("CREDIT");

    expect(
      resolveTransactionDeductionCode(
        {
          type: "expense",
          category: { name: "대중교통", parent: { name: "데이트" } },
          card: { card_type: "credit" },
          tags: [],
        },
        rules,
      ),
    ).toBe("CREDIT");
  });

  it("부모 없는 최상위 카테고리는 하위 호환용 category 잎 매핑을 유지한다", () => {
    expect(
      resolveTransactionDeductionCode(
        {
          type: "expense",
          category: { name: "월세", parent: null },
          card: { card_type: "credit" },
          tags: [],
        },
        rules,
      ),
    ).toBe("EXCLUDED");
  });

  it("구 DB처럼 category_path 규칙이 없으면 잎 이름 매핑으로 fallback한다", () => {
    const legacyOnly: TaxMappingRule[] = [
      { source_kind: "card_type", source_value: "credit", deduction_code: "CREDIT", priority: 10 },
      { source_kind: "category", source_value: "월세", deduction_code: "EXCLUDED", priority: 100 },
    ];
    expect(
      resolveTransactionDeductionCode(
        {
          type: "expense",
          category: { name: "월세", parent: { name: "주거" } },
          card: { card_type: "credit" },
          tags: [],
        },
        legacyOnly,
      ),
    ).toBe("EXCLUDED");
  });

  it("정렬되지 않은 규칙을 넘겨도 priority와 EXCLUDED 우선을 지킨다", () => {
    const unsorted: TaxMappingRule[] = [
      { source_kind: "card_type", source_value: "credit", deduction_code: "CREDIT", priority: 10 },
      { source_kind: "tag", source_value: "전통시장", deduction_code: "MARKET", priority: 30 },
    ];
    expect(
      resolveTransactionDeductionCode(
        {
          type: "expense",
          category: { name: "장보기", parent: { name: "식비" } },
          card: { card_type: "credit" },
          tags: [{ tag: { name: "전통시장" } }],
        },
        unsorted,
      ),
    ).toBe("MARKET");

    expect(
      resolveTransactionDeductionCode(
        {
          type: "expense",
          category: { name: "기타", parent: { name: "생활" } },
          card: { card_type: "credit" },
          tags: [{ tag: { name: "전통시장" } }],
        },
        rules,
      ),
    ).toBe("EXCLUDED");
  });

  it("매칭 규칙이 없으면 null(미분류)을 반환한다", () => {
    expect(
      resolveTransactionDeductionCode(
        {
          type: "expense",
          category: { name: "기타", parent: { name: "용돈" } },
          payment_method: { name: "계좌이체" },
          card: null,
          tags: [],
        },
        rules,
      ),
    ).toBeNull();
  });

  it("현금영수증 태그는 카드가 없는 현금·계좌이체에만 적용되고 신용카드 태그 오입력은 무시한다", () => {
    const cashReceiptRules: TaxMappingRule[] = [
      { source_kind: "card_type", source_value: "credit", deduction_code: "CREDIT", priority: 10 },
      { source_kind: "cash_receipt", source_value: "issued", deduction_code: "DEBIT_CASH", priority: 25 },
      { source_kind: "tag", source_value: "전통시장", deduction_code: "MARKET", priority: 30 },
      { source_kind: "category_path", source_value: "생활/보험", deduction_code: "EXCLUDED", priority: 100 },
    ];

    // 계좌이체 + 현금영수증 → DEBIT_CASH
    expect(
      resolveTransactionDeductionCode(
        {
          type: "expense",
          category: { name: "외식", parent: { name: "식비" } },
          payment_method: { name: "계좌이체" },
          card: null,
          tags: [{ tag: { name: "현금영수증" } }],
        },
        cashReceiptRules,
      ),
    ).toBe("DEBIT_CASH");

    // 현금 + 현금영수증 → DEBIT_CASH, 태그 없으면 null(미분류)
    expect(
      resolveTransactionDeductionCode(
        {
          type: "expense",
          category: { name: "외식", parent: { name: "식비" } },
          payment_method: { name: "현금" },
          card: null,
          tags: [{ tag: { name: "현금영수증" } }],
        },
        cashReceiptRules,
      ),
    ).toBe("DEBIT_CASH");
    expect(
      resolveTransactionDeductionCode(
        {
          type: "expense",
          category: { name: "외식", parent: { name: "식비" } },
          payment_method: { name: "현금" },
          card: null,
          tags: [],
        },
        cashReceiptRules,
      ),
    ).toBeNull();

    // 선불(네이버페이·상품권·지역화폐) + 현금영수증 → DEBIT_CASH, 태그 없으면 null(미분류)
    for (const prepaid of ["네이버페이", "상품권", "지역화폐"]) {
      expect(
        resolveTransactionDeductionCode(
          {
            type: "expense",
            category: { name: "외식", parent: { name: "식비" } },
            payment_method: { name: prepaid },
            card: null,
            tags: [{ tag: { name: "현금영수증" } }],
          },
          cashReceiptRules,
        ),
      ).toBe("DEBIT_CASH");
      expect(
        resolveTransactionDeductionCode(
          {
            type: "expense",
            category: { name: "외식", parent: { name: "식비" } },
            payment_method: { name: prepaid },
            card: null,
            tags: [],
          },
          cashReceiptRules,
        ),
      ).toBeNull();
      expect(
        resolveTransactionDeductionCode(
          {
            type: "expense",
            category: { name: "외식", parent: { name: "식비" } },
            payment_method: { name: prepaid },
            card: null,
            tags: [{ tag: { name: "미발급확정" } }],
          },
          cashReceiptRules,
        ),
      ).toBe("EXCLUDED");
    }

    // 신용카드에 #현금영수증 태그가 잘못 붙어도 CREDIT 유지
    expect(
      resolveTransactionDeductionCode(
        {
          type: "expense",
          category: { name: "외식", parent: { name: "식비" } },
          payment_method: { name: "카드" },
          card: { card_type: "credit" },
          tags: [{ tag: { name: "현금영수증" } }],
        },
        cashReceiptRules,
      ),
    ).toBe("CREDIT");

    // 전통시장(30) > 현금영수증(25)
    expect(
      resolveTransactionDeductionCode(
        {
          type: "expense",
          category: { name: "장보기", parent: { name: "식비" } },
          payment_method: { name: "현금" },
          card: null,
          tags: [{ tag: { name: "전통시장" } }, { tag: { name: "현금영수증" } }],
        },
        cashReceiptRules,
      ),
    ).toBe("MARKET");

    // EXCLUDED 카테고리 + 현금영수증 → EXCLUDED 우선
    expect(
      resolveTransactionDeductionCode(
        {
          type: "expense",
          category: { name: "보험", parent: { name: "생활" } },
          payment_method: { name: "계좌이체" },
          card: null,
          tags: [{ tag: { name: "현금영수증" } }],
        },
        cashReceiptRules,
      ),
    ).toBe("EXCLUDED");
  });
});

describe("resolveBaseLimit", () => {
  const limits: TaxBaseLimitRow[] = [
    { max_total_salary: 70_000_000, min_child_count: 0, base_limit: 3_000_000, label: "7천만 이하 · 무자녀" },
    { max_total_salary: 70_000_000, min_child_count: 1, base_limit: 3_500_000, label: "7천만 이하 · 자녀 1명" },
    { max_total_salary: 70_000_000, min_child_count: 2, base_limit: 4_000_000, label: "7천만 이하 · 자녀 2명 이상" },
    { max_total_salary: 120_000_000, min_child_count: 0, base_limit: 2_500_000, label: "7천만~1.2억" },
    { max_total_salary: null, min_child_count: 0, base_limit: 2_000_000, label: "1.2억 초과" },
  ];
  const legacy = {
    base_limit_under_70m: 3_000_000,
    base_limit_70m_to_120m: 2_500_000,
    base_limit_over_120m: 2_000_000,
  };

  it("총급여가 null이면 null을 반환한다", () => {
    expect(resolveBaseLimit(null, 2, limits, legacy)).toBeNull();
  });

  it("7,000만원 이하 경계와 자녀 0·1·2·3명을 정확히 판정한다", () => {
    expect(resolveBaseLimit(70_000_000, 0, limits, legacy)).toEqual({
      base_limit: 3_000_000,
      label: "7천만 이하 · 무자녀",
    });
    expect(resolveBaseLimit(70_000_000, 1, limits, legacy)).toEqual({
      base_limit: 3_500_000,
      label: "7천만 이하 · 자녀 1명",
    });
    expect(resolveBaseLimit(70_000_000, 2, limits, legacy)).toEqual({
      base_limit: 4_000_000,
      label: "7천만 이하 · 자녀 2명 이상",
    });
    expect(resolveBaseLimit(70_000_000, 3, limits, legacy)).toEqual({
      base_limit: 4_000_000,
      label: "7천만 이하 · 자녀 2명 이상",
    });
  });

  it("7,000만원 초과·1.2억원 경계와 단일 자녀 행 구간을 처리한다", () => {
    expect(resolveBaseLimit(70_000_001, 2, limits, legacy)?.base_limit).toBe(2_500_000);
    expect(resolveBaseLimit(120_000_000, 0, limits, legacy)?.base_limit).toBe(2_500_000);
    expect(resolveBaseLimit(120_000_001, 2, limits, legacy)?.base_limit).toBe(2_000_000);
  });

  it("한도 테이블이 비어 있으면 레거시 3개 컬럼으로 fallback한다", () => {
    expect(resolveBaseLimit(50_000_000, 1, [], legacy)?.base_limit).toBe(3_000_000);
    expect(resolveBaseLimit(90_000_000, 0, [], legacy)?.base_limit).toBe(2_500_000);
    expect(resolveBaseLimit(150_000_000, 0, [], legacy)?.base_limit).toBe(2_000_000);
  });
});

describe("computeTaxCardScenario", () => {
  const base = {
    totalSalary: 50_000_000,
    threshold: new Decimal(12_500_000),
    totalLimit: new Decimal(6_000_000),
    creditRate: 0.15,
    debitCashRate: 0.3,
  };

  it("총급여가 없거나 0이면 salary_required를 반환한다", () => {
    const nullSalary = computeTaxCardScenario({
      ...base,
      totalSalary: null,
      threshold: new Decimal(0),
      eligibleTotal: new Decimal(1_000_000),
      rawDeduction: new Decimal(0),
      expectedDeduction: new Decimal(0),
      totalLimit: null,
    });
    expect(nullSalary.phase).toBe("salary_required");
    expect(nullSalary.recommended_payment).toBeNull();
    expect(nullSalary.remaining_to_threshold.toFixed(0)).toBe("0");

    const zeroSalary = computeTaxCardScenario({
      ...base,
      totalSalary: 0,
      threshold: new Decimal(0),
      eligibleTotal: new Decimal(0),
      rawDeduction: new Decimal(0),
      expectedDeduction: new Decimal(0),
    });
    expect(zeroSalary.phase).toBe("salary_required");
  });

  it("시작선 미도달 시 신용카드 우선과 남은 금액을 반환한다", () => {
    const res = computeTaxCardScenario({
      ...base,
      eligibleTotal: new Decimal(12_499_999),
      rawDeduction: new Decimal(0),
      expectedDeduction: new Decimal(0),
    });
    expect(res.phase).toBe("before_threshold");
    expect(res.recommended_payment).toBe("credit");
    expect(res.remaining_to_threshold.toFixed(0)).toBe("1");
    expect(res.remaining_deduction_limit.toFixed(0)).toBe("6000000");
    expect(res.summary).toContain("1원");
    expect(res.summary).toContain("신용카드");
  });

  it("시작선 정확히 도달·초과 시 체크카드·현금영수증 우선을 반환한다", () => {
    const exact = computeTaxCardScenario({
      ...base,
      eligibleTotal: new Decimal(12_500_000),
      rawDeduction: new Decimal(0),
      expectedDeduction: new Decimal(0),
    });
    expect(exact.phase).toBe("after_threshold");
    expect(exact.recommended_payment).toBe("debit_cash");
    expect(exact.remaining_to_threshold.toFixed(0)).toBe("0");
    expect(exact.summary).toContain("30%");
    expect(exact.summary).toContain("15%");

    const over = computeTaxCardScenario({
      ...base,
      eligibleTotal: new Decimal(20_000_000),
      rawDeduction: new Decimal(5_999_999),
      expectedDeduction: new Decimal(5_999_999),
    });
    expect(over.phase).toBe("after_threshold");
    expect(over.remaining_deduction_limit.toFixed(0)).toBe("1");
  });

  it("총 공제한도 도달·초과 시 limit_reached를 반환한다", () => {
    const exactCap = computeTaxCardScenario({
      ...base,
      eligibleTotal: new Decimal(40_000_000),
      rawDeduction: new Decimal(6_000_000),
      expectedDeduction: new Decimal(6_000_000),
    });
    expect(exactCap.phase).toBe("limit_reached");
    expect(exactCap.recommended_payment).toBe("any");
    expect(exactCap.remaining_deduction_limit.toFixed(0)).toBe("0");

    const overCap = computeTaxCardScenario({
      ...base,
      eligibleTotal: new Decimal(60_000_000),
      rawDeduction: new Decimal(8_500_000),
      expectedDeduction: new Decimal(6_000_000),
    });
    expect(overCap.phase).toBe("limit_reached");
    expect(overCap.remaining_deduction_limit.toFixed(0)).toBe("0");
  });
});
