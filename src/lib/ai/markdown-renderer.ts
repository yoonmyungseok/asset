/**
 * AI 자산 분석 리포트 마크다운 렌더러 (Phase G3-1).
 *
 * 순수 함수로 구현해 파일·DB·네트워크 접근 없이 단위 테스트가 가능하다.
 */
import type { AiExecutionSource } from "@/lib/ai/cache";
import { AI_REPORT_DISCLAIMER, type AssetAiReport } from "@/lib/ai/schema";
import type { AiReportType, SanitizedAssetReportPayload } from "@/lib/ai/types";

export type RenderAssetAiReportInput = {
  reportType: AiReportType;
  periodKey: string;
  asOfDate: string;
  source: AiExecutionSource;
  model: string;
  cached: boolean;
  inputHash: string;
  createdAt: string;
  attemptedModels: string[];
  overview: SanitizedAssetReportPayload["overview"];
  report: AssetAiReport;
};

const REPORT_TYPE_LABEL: Record<AiReportType, string> = {
  monthly: "월간 통합 자산",
  weekly: "주간 자산 점검",
  portfolio: "포트폴리오·리밸런싱",
  tax: "연말정산·절세 전략",
};

const SOURCE_LABEL: Record<AiExecutionSource, string> = {
  gemini: "Gemini API (무료 티어)",
  ollama: "로컬 Ollama",
  template: "규칙 기반 템플릿",
};

const DOMAIN_LABEL: Record<string, string> = {
  cashflow: "현금흐름",
  portfolio: "포트폴리오",
  tax: "연말정산·절세",
  debt: "부채",
  card: "카드·혜택",
};

const STATUS_BADGE: Record<string, string> = {
  good: "양호",
  watch: "관찰",
  action: "조치 필요",
};

function section(title: string, body: string): string {
  return `## ${title}\n\n${body}\n`;
}

/**
 * Structured Output 리포트와 메타 정보를 읽기 쉬운 마크다운 문서로 변환한다.
 */
export function renderAssetAiReportMarkdown(input: RenderAssetAiReportInput): string {
  const typeLabel = REPORT_TYPE_LABEL[input.reportType];
  const sourceLabel = SOURCE_LABEL[input.source];
  const shortHash = input.inputHash.slice(0, 12);
  const disclaimer = input.report.disclaimer.trim() || AI_REPORT_DISCLAIMER;

  const lines: string[] = [
    `# AI ${typeLabel} 리포트 (${input.periodKey})`,
    "",
    `- 기준일: ${input.asOfDate}`,
    `- 생성 시각: ${input.createdAt}`,
    `- 분석 출처: ${sourceLabel} (\`${input.model}\`${input.cached ? ", 캐시 재사용" : ""})`,
    `- 입력 해시: \`${shortHash}\` (시도 모델 ${input.attemptedModels.length}건)`,
    `- 데이터 원칙: 비식별 집계 전용 (계좌번호·주민번호·실명·금융사·키·적요 제외)`,
    "",
  ];

  // 1. 한 줄 요약 + 핵심 지표
  const overviewLines = [
    `> **${input.report.headline}**`,
    "",
    `| 항목 | 수치 |`,
    `|---|---|`,
    `| 총자산 | ${input.overview.total_assets}원 |`,
    `| 총부채 | ${input.overview.total_liabilities}원 |`,
    `| 순자산 | ${input.overview.net_worth}원 |`,
    `| 투자 / 현금 비중 | ${input.overview.investment_ratio_percent}% / ${input.overview.cash_ratio_percent}% |`,
    `| 부채비율 | ${input.overview.debt_ratio_percent !== null ? `${input.overview.debt_ratio_percent}%` : "미산출"} |`,
  ];
  lines.push(section("핵심 요약", overviewLines.join("\n")));

  // 2. 영역별 건강 신호
  const signalRows = [
    `| 영역 | 상태 | 요약 |`,
    `|---|---|---|`,
    ...input.report.health_signals.map(
      (s) => `| ${DOMAIN_LABEL[s.domain] ?? s.domain} | ${STATUS_BADGE[s.status] ?? s.status} | ${s.summary} |`,
    ),
  ];
  lines.push(section("영역별 점검 신호", signalRows.join("\n")));

  // 3. 교차 인사이트
  const insightLines = input.report.cross_insights.map((item) => `- ${item}`);
  lines.push(section("교차 인사이트", insightLines.join("\n")));

  // 4. 영역별 상세 해석
  lines.push(section("현금흐름·소비 해석", input.report.cashflow_review));
  lines.push(section("포트폴리오·리밸런싱 해석", input.report.portfolio_review));
  lines.push(section("연말정산·절세 전략", input.report.tax_strategy));

  // 5. 우선순위 실행 체크리스트
  const sortedActions = [...input.report.action_items].sort(
    (a, b) => a.priority - b.priority,
  );
  const actionLines = sortedActions.map(
    (item) =>
      `- [ ] **[P${item.priority} · ${DOMAIN_LABEL[item.category] ?? item.category}] ${item.title}** — ${item.rationale}`,
  );
  lines.push(section("실행 체크리스트", actionLines.join("\n")));

  // 6. 면책 고지
  lines.push(section("면책 고지", disclaimer));

  return lines.join("\n");
}
