import { describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import { TAX_CARD_2027_DRAFT } from "@/lib/data/tax-card-rules-2027";

import { runTaxCardSeed } from "../../prisma/seed";

describe("tax card seed", () => {
  it("2027년 기준표 1행·공제율 5행·매핑 9행을 멱등하게 시드한다", async () => {
    await runTaxCardSeed(prisma);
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
    expect(mappings).toHaveLength(9);
  });
});
