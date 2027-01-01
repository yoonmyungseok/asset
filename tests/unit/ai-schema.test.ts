import { describe, expect, it } from "vitest";

import {
  AI_REPORT_DISCLAIMER,
  AssetAiReportSchema,
  buildGeminiResponseJsonSchema,
  parseAssetAiReportJson,
} from "@/lib/ai/schema";

const VALID_REPORT = {
  headline: "2027년 1월 순자산이 전월 대비 안정적으로 유지되었습니다.",
  health_signals: [
    { domain: "cashflow", status: "good", summary: "실소비 기준 흑자 상태입니다." },
    { domain: "portfolio", status: "watch", summary: "목표 비중 밴드 이탈 1건이 있습니다." },
  ],
  cross_insights: ["비상금 개월수와 연금 잔여 한도를 함께 고려할 수 있습니다."],
  cashflow_review: "수입 대비 실소비가 안정적이며 고정비 비중이 낮습니다.",
  portfolio_review: "보유 종목 2건 중 위험자산 비중이 70% 한도 이내입니다.",
  tax_strategy: "카드 25% 시작선 도달 전 구간으로 신용카드 활용이 유리합니다.",
  action_items: [
    {
      priority: 1,
      category: "portfolio",
      title: "다음 납입금으로 목표 비중 조정",
      rationale: "허용 밴드 이탈 1건이 감지되었습니다.",
    },
  ],
  disclaimer: AI_REPORT_DISCLAIMER,
};

describe("ai/schema (Phase G2-2)", () => {
  it("converts Zod v4 schema into clean Gemini responseJsonSchema without unsupported keys", () => {
    const jsonSchema = buildGeminiResponseJsonSchema(AssetAiReportSchema);
    const serialized = JSON.stringify(jsonSchema);

    expect(jsonSchema.type).toBe("object");
    expect(jsonSchema.properties).toBeDefined();
    expect(serialized).not.toContain('"$schema"');
    expect(serialized).not.toContain('"additionalProperties"');
    expect(serialized).not.toContain('"$defs"');
  });

  it("parses valid JSON and fenced JSON and fills missing disclaimer", () => {
    const parsed = parseAssetAiReportJson(JSON.stringify(VALID_REPORT));
    expect(parsed.headline).toBe(VALID_REPORT.headline);
    expect(parsed.action_items).toHaveLength(1);

    const withoutDisclaimer = { ...VALID_REPORT, disclaimer: "" };
    const fenced = "```json\n" + JSON.stringify(withoutDisclaimer) + "\n```";
    const parsedFenced = parseAssetAiReportJson(fenced);
    expect(parsedFenced.disclaimer).toBe(AI_REPORT_DISCLAIMER);
  });

  it("rejects malformed JSON or missing required fields", () => {
    expect(() => parseAssetAiReportJson("not-json")).toThrow();
    expect(() => parseAssetAiReportJson(JSON.stringify({ headline: "only-one-field" }))).toThrow();
  });
});
