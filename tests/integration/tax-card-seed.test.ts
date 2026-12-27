import { describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { TAX_CARD_2027_DRAFT } from "@/lib/data/tax-card-rules-2027";

import { runTaxCardSeed } from "../../prisma/seed";

describe("tax card seed", () => {
  it("2027년 기준표 1행·공제율 5행·자녀별 한도 5행·매핑 32행을 멱등하게 시드하고 폐기 매핑을 제거한다", async () => {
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
    expect(rule.extra_limit).toBe(3000000);
    expect(rule.status).toBe("draft-assumption");

    // SQLite NULL 유니크 특성에도 max_total_salary=null 행이 중복 생성되지 않아야 한다.
    const baseLimits = await prisma.taxCardBaseLimit.findMany({
      where: { rule_year_id: rule.id },
    });
    expect(baseLimits).toHaveLength(5);
    expect(baseLimits.filter((row) => row.max_total_salary === null)).toHaveLength(1);

    const rates = await prisma.taxCardRate.findMany({
      where: { rule_year_id: rule.id },
    });
    expect(rates).toHaveLength(TAX_CARD_2027_DRAFT.rates.length);
    const rateByCode = new Map(rates.map((rate) => [rate.code, rate.rate]));
    expect(rateByCode.get("CREDIT")).toBe(0.15);
    expect(rateByCode.get("DEBIT_CASH")).toBe(0.3);
    expect(rateByCode.get("TRANSIT")).toBe(0.4);

    const mappings = await prisma.taxDeductionMapping.findMany({
      where: { rule_year_id: rule.id },
    });
    expect(mappings).toHaveLength(32);

    const bySource = new Map(
      mappings.map((mapping) => [`${mapping.source_kind}:${mapping.source_value}`, mapping.deduction_code]),
    );
    expect(bySource.get("cash_receipt:issued")).toBe("DEBIT_CASH");
    expect(bySource.has("payment_method:현금")).toBe(false);
    // 초안 반영: 따릉이는 대중교통, 제외 9종은 EXCLUDED
    expect(bySource.get("category:따릉이")).toBe("TRANSIT");
    for (const name of ["월세", "보험", "카드대금", "로또", "김포페이충전", "반환예정", "지방세", "세금", "코인"]) {
      expect(bySource.get(`category:${name}`)).toBe("EXCLUDED");
    }
    // 전체 경로 기준 매핑: 잎 이름이 중복돼도 경로로 구분된다
    expect(bySource.get("category_path:교통/대중교통")).toBe("TRANSIT");
    expect(bySource.get("category_path:교통/따릉이")).toBe("TRANSIT");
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
});
