import { describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { TAX_CARD_2027_DRAFT } from "@/lib/data/tax-card-rules-2027";
import { seedPaymentMethods } from "@/lib/services/core";
import { PREPAID_PAYMENT_METHODS } from "@/lib/utils/tax-deduction-tags";

import { runSeed, runTaxCardSeed } from "../../prisma/seed";

describe("tax card seed", () => {
  it("2027년 기준표 1행·공제율 4행·자녀별 한도 9행·매핑 29행을 멱등하게 시드하고 폐기 매핑·공제율을 제거한다", async () => {
    await runTaxCardSeed(prisma);
    // 과거 시드에서 남아 있던 무조건 현금 매핑이 재실행 시 제거되는지 함께 검증한다.
    const ruleBefore = await prisma.taxCardRuleYear.findUniqueOrThrow({ where: { year: 2027 } });
    await prisma.taxDeductionMapping.create({
      data: {
        rule_year_id: ruleBefore.id,
        source_kind: "payment_method",
        source_value: "현금",
        deduction_code: "DEBIT_CASH",
        priority: 20,
        reason: "폐기 대상 레거시 매핑",
      },
    });
    await runTaxCardSeed(prisma);

    const rule = await prisma.taxCardRuleYear.findUniqueOrThrow({
      where: { year: 2027 },
    });
    expect(rule.threshold_rate).toBe(TAX_CARD_2027_DRAFT.thresholdRate);
    expect(rule.base_limit_under_70m).toBe(3000000);
    expect(rule.base_limit_70m_to_120m).toBe(2500000);
    expect(rule.base_limit_over_120m).toBe(2000000);
    // 추가한도는 7천만원 기준 2구간이다(조특법 제126조의2 제11항제1호).
    expect(rule.extra_limit).toBe(2000000);
    expect(rule.extra_limit_over_70m).toBe(1000000);
    expect(rule.status).toBe("confirmed");

    // SQLite NULL 유니크 특성에도 max_total_salary=null 행이 중복 생성되지 않아야 한다.
    const baseLimits = await prisma.taxCardBaseLimit.findMany({
      where: { rule_year_id: rule.id },
    });
    expect(baseLimits).toHaveLength(9);
    expect(baseLimits.filter((row) => row.max_total_salary === null)).toHaveLength(3);

    const rates = await prisma.taxCardRate.findMany({
      where: { rule_year_id: rule.id },
    });
    expect(rates).toHaveLength(TAX_CARD_2027_DRAFT.rates.length);
    const rateByCode = new Map(rates.map((rate) => [rate.code, rate.rate]));
    expect(rateByCode.get("CREDIT")).toBe(0.15);
    expect(rateByCode.get("DEBIT_CASH")).toBe(0.3);
    // 2027년 확정법에서 대중교통 우대 삭제 → TRANSIT 공제율 행이 남지 않아야 한다.
    expect(rateByCode.has("TRANSIT")).toBe(false);

    const mappings = await prisma.taxDeductionMapping.findMany({
      where: { rule_year_id: rule.id },
    });
    expect(mappings).toHaveLength(29);

    const bySource = new Map(
      mappings.map((mapping) => [`${mapping.source_kind}:${mapping.source_value}`, mapping.deduction_code]),
    );
    expect(bySource.get("cash_receipt:issued")).toBe("DEBIT_CASH");
    expect(bySource.get("cash_receipt:unissued")).toBe("EXCLUDED");
    expect(bySource.has("payment_method:현금")).toBe(false);
    // 대중교통 매핑 삭제: 대중교통·따릉이는 결제수단 기본 매핑으로 환원된다.
    for (const key of ["category:대중교통", "category:따릉이", "category_path:교통/대중교통", "category_path:교통/따릉이"]) {
      expect(bySource.has(key)).toBe(false);
    }
    for (const name of ["월세", "보험", "카드대금", "로또", "김포페이충전", "반환예정", "지방세", "세금", "코인"]) {
      expect(bySource.get(`category:${name}`)).toBe("EXCLUDED");
    }
    for (const path of [
      "주거/월세",
      "주거/관리비",
      "주거/공과금",
      "생활/보험",
      "생활/카드대금",
      "생활/로또",
      "생활/김포페이충전",
      "반환예정",
      "기타/지방세",
      "기타/세금",
      "투자/코인",
    ]) {
      expect(bySource.get(`category_path:${path}`)).toBe("EXCLUDED");
    }
  });

  it("runSeed와 seedPaymentMethods가 선불 결제수단(네이버페이·상품권·지역화폐)을 멱등하게 시드한다", async () => {
    await runSeed(prisma);
    await seedPaymentMethods(prisma);
    const methods = await prisma.paymentMethod.findMany({ orderBy: { id: "asc" } });
    const names = methods.map((m) => m.name);
    for (const name of ["현금", "카드", "계좌이체", ...PREPAID_PAYMENT_METHODS]) {
      expect(names).toContain(name);
    }
    expect(names.filter((n) => n === "네이버페이")).toHaveLength(1);
    expect(names.filter((n) => n === "상품권")).toHaveLength(1);
    expect(names.filter((n) => n === "지역화폐")).toHaveLength(1);
  });
});
