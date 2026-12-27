import { describe, expect, it } from "vitest";

import {
  buildCategoryPathKey,
  collectPathGovernedLeaves,
  resolveTransactionDeductionCode,
  type TaxMappingRule,
} from "@/lib/services/tax-card-tracker";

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
});
