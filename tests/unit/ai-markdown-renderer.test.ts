import { describe, expect, it } from "vitest";

import { renderAssetAiReportMarkdown } from "@/lib/ai/markdown-renderer";
import { AI_REPORT_DISCLAIMER } from "@/lib/ai/schema";

describe("renderAssetAiReportMarkdown (Phase G3-1)", () => {
  it("renders structured report sections, sorted action priorities, metadata, and disclaimer", () => {
    const md = renderAssetAiReportMarkdown({
      reportType: "monthly",
      periodKey: "2027-01",
      asOfDate: "2027-01-20",
      source: "gemini",
      model: "gemini-helium",
      cached: true,
      inputHash: "abcdef1234567890abcdef1234567890",
      createdAt: "2027-01-20T09:00:00.000Z",
      attemptedModels: ["gemini:gemini-helium"],
      overview: {
        total_assets: "100000000",
        total_liabilities: "5000000",
        net_worth: "95000000",
        investment_total: "70000000",
        cash_total: "30000000",
        investment_ratio_percent: "70",
        cash_ratio_percent: "30",
        debt_ratio_percent: "5",
        net_worth_delta_amount: "2000000",
        net_worth_delta_rate: "2.15",
      },
      report: {
        headline: "순자산 95,000,000원으로 안정적인 흑자 구간입니다.",
        health_signals: [
          { domain: "cashflow", status: "good", summary: "저축률 60% 유지" },
          { domain: "portfolio", status: "action", summary: "밴드 이탈 1건" },
        ],
        cross_insights: ["비상금이 충분해 연금 한도 우선 배분을 검토할 수 있습니다."],
        cashflow_review: "실소비 기준 흑자입니다.",
        portfolio_review: "목표 비중 밴드 점검이 필요합니다.",
        tax_strategy: "카드 25% 시작선 이전입니다.",
        action_items: [
          {
            priority: 3,
            category: "tax",
            title: "공제 태그 점검",
            rationale: "미분류 지출 0건 유지",
          },
          {
            priority: 1,
            category: "portfolio",
            title: "다음 납입금 리밸런싱",
            rationale: "허용 밴드 이탈 1건",
          },
        ],
        disclaimer: AI_REPORT_DISCLAIMER,
      },
    });

    expect(md).toContain("# AI 월간 통합 자산 리포트 (2027-01)");
    expect(md).toContain("Gemini API (무료 티어)");
    expect(md).toContain("`gemini-helium`, 캐시 재사용");
    expect(md).toContain("`abcdef123456`");
    expect(md).toContain("## 영역별 점검 신호");
    expect(md).toContain("| 포트폴리오 | 조치 필요 | 밴드 이탈 1건 |");
    expect(md).toContain("## 실행 체크리스트");
    expect(md).toContain("## 면책 고지");
    expect(md).toContain(AI_REPORT_DISCLAIMER);

    // priority 오름차순 정렬 확인 ([P1]이 [P3]보다 먼저 나와야 함)
    expect(md.indexOf("[P1 · 포트폴리오]")).toBeLessThan(md.indexOf("[P3 · 연말정산·절세]"));
  });
});
