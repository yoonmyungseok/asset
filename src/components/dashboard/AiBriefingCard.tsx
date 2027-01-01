'use client';

import { useState } from 'react';
import { Card } from '@astryxdesign/core/Card';
import { api } from '@/lib/api/client';
import type { AiBriefingResponse, AiBriefingSource } from '@/types/api';
import { DashboardPlaceholder, DashboardQueryError } from './DashboardLoadState';
import type { DashboardQuery } from './useDashboardQuery';
import styles from '@/app/dashboard.module.css';

type Props = {
  query: DashboardQuery<AiBriefingResponse>;
};

const SOURCE_BADGE: Record<AiBriefingSource, { label: string; className: string }> = {
  gemini: {
    label: 'Gemini',
    className: 'border-indigo-200 bg-indigo-50 text-indigo-700',
  },
  ollama: {
    label: '로컬 LLM',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  },
  template: {
    label: '규칙 요약',
    className: 'border-gray-200 bg-gray-100 text-gray-700',
  },
};

const DOMAIN_LABEL: Record<string, string> = {
  cashflow: '현금흐름',
  portfolio: '포트폴리오',
  tax: '연말정산',
  debt: '부채',
  card: '카드',
};

const STATUS_STYLE: Record<string, { label: string; className: string }> = {
  good: { label: '양호', className: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  watch: { label: '관찰', className: 'border-amber-200 bg-amber-50 text-amber-800' },
  action: { label: '조치 필요', className: 'border-rose-200 bg-rose-50 text-rose-700' },
};

export function AiBriefingCard({ query }: Props) {
  const [generated, setGenerated] = useState<AiBriefingResponse | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);

  const data = generated ?? query.data;
  const hasReport = Boolean(data?.report);

  const handleGenerate = async () => {
    setGenerating(true);
    setGenerateError(null);
    try {
      const result = await api.generateAiBriefing({
        type: 'monthly',
        force: hasReport,
      });
      setGenerated(result);
    } catch (e) {
      setGenerateError(e instanceof Error ? e.message : 'AI 자산 브리핑 생성에 실패했습니다.');
    } finally {
      setGenerating(false);
    }
  };

  const badge = data?.source ? SOURCE_BADGE[data.source] : null;

  return (
    <Card className={styles.card}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <h3 className="section-title !mb-0 order-1">AI 월간 자산 브리핑</h3>

        <button
          type="button"
          onClick={handleGenerate}
          disabled={generating}
          className="order-2 shrink-0 whitespace-nowrap rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-50 sm:order-3"
        >
          {generating ? '분석 중...' : hasReport ? '새로 분석' : 'AI 브리핑 생성'}
        </button>

        {(badge || (data?.cached && hasReport)) && (
          <div className="order-3 flex w-full flex-wrap items-center gap-1.5 sm:order-2 sm:mr-auto sm:w-auto">
            {badge && (
              <span
                className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}
              >
                {badge.label}
                {data?.model ? ` · ${data.model}` : ''}
              </span>
            )}
            {data?.cached && hasReport && (
              <span className="rounded-md border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] font-medium text-gray-600">
                캐시
              </span>
            )}
          </div>
        )}
      </div>

      {generateError && (
        <p
          role="alert"
          className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
        >
          {generateError}
        </p>
      )}

      {query.status === 'loading' && !data ? (
        <div role="status" aria-label="AI 브리핑 캐시 조회 중">
          <DashboardPlaceholder className="h-16" />
        </div>
      ) : query.status === 'error' && !data ? (
        <DashboardQueryError
          message="AI 브리핑 상태를 불러오지 못했습니다."
          onRetry={query.reload}
        />
      ) : !data?.report ? (
        <p className="text-muted text-sm leading-relaxed">
          아직 생성된 {data?.period_key ?? '이번 달'} 브리핑이 없습니다. 상단의{' '}
          <strong>AI 브리핑 생성</strong> 버튼을 누르면 비식별 집계 데이터로 월간 요약과 실행
          체크리스트를 생성합니다.
        </p>
      ) : (
        <div className="space-y-4">
          <p className="text-sm font-semibold leading-relaxed text-gray-900 break-words">
            {data.report.headline}
          </p>

          {data.report.health_signals.length > 0 && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {data.report.health_signals.map((signal, idx) => {
                const st = STATUS_STYLE[signal.status] ?? STATUS_STYLE.watch;
                return (
                  <div
                    key={`${signal.domain}-${idx}`}
                    className="rounded-xl border border-gray-100 bg-gray-50/70 p-3"
                  >
                    <div className="mb-1 flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-gray-800">
                        {DOMAIN_LABEL[signal.domain] ?? signal.domain}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${st.className}`}
                      >
                        {st.label}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-gray-600 break-words">
                      {signal.summary}
                    </p>
                  </div>
                );
              })}
            </div>
          )}

          {data.report.cross_insights.length > 0 && (
            <div>
              <h4 className="mb-1.5 text-xs font-semibold text-gray-700">핵심 교차 인사이트</h4>
              <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-gray-700">
                {data.report.cross_insights.map((insight, idx) => (
                  <li key={idx} className="break-words">
                    {insight}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {data.report.action_items.length > 0 && (
            <div>
              <h4 className="mb-1.5 text-xs font-semibold text-gray-700">우선순위 체크리스트</h4>
              <ul className="space-y-1.5">
                {[...data.report.action_items]
                  .sort((a, b) => a.priority - b.priority)
                  .map((item, idx) => (
                    <li
                      key={idx}
                      className="rounded-lg border border-gray-100 bg-white px-3 py-2 text-xs leading-relaxed text-gray-700 break-words"
                    >
                      <span className="mr-1.5 font-semibold text-gray-900">
                        [P{item.priority} · {DOMAIN_LABEL[item.category] ?? item.category}]
                      </span>
                      <span className="font-medium text-gray-900">{item.title}</span>
                      <span className="text-gray-500"> — {item.rationale}</span>
                    </li>
                  ))}
              </ul>
            </div>
          )}

          <p className="text-[11px] leading-relaxed text-gray-500">
            ※ {data.report.disclaimer}
          </p>
        </div>
      )}
    </Card>
  );
}
