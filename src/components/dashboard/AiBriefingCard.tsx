'use client';

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Card } from '@astryxdesign/core/Card';
import Link from 'next/link';
import { api } from '@/lib/api/client';
import type { AiBriefingReportType, AiBriefingResponse, AiBriefingSource } from '@/types/api';
import { DashboardPlaceholder, DashboardQueryError } from './DashboardLoadState';
import type { DashboardQuery } from './useDashboardQuery';
import styles from '@/app/dashboard.module.css';

type Props = {
  query: DashboardQuery<AiBriefingResponse>;
  monthlyContent?: ReactNode;
  onMonthlyRefresh?: () => Promise<void>;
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

const REPORT_TABS: Array<{ value: AiBriefingReportType; label: string }> = [
  { value: 'monthly', label: '월간' },
  { value: 'weekly', label: '주간' },
  { value: 'portfolio', label: '포트폴리오' },
  { value: 'tax', label: '세금' },
];

const REPORT_EMPTY_HINT: Record<AiBriefingReportType, string> = {
  monthly: '월간 요약과 실행 체크리스트를 생성합니다.',
  weekly: '주간 요약과 실행 체크리스트를 생성합니다.',
  portfolio: '포트폴리오 진단과 실행 체크리스트를 생성합니다.',
  tax: '세금 전략과 실행 체크리스트를 생성합니다.',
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

export function AiBriefingCard({ query, monthlyContent, onMonthlyRefresh }: Props) {
  const [activeType, setActiveType] = useState<AiBriefingReportType>('monthly');
  const [reportsByType, setReportsByType] = useState<
    Partial<Record<AiBriefingReportType, AiBriefingResponse>>
  >({});
  const [loadingType, setLoadingType] = useState<AiBriefingReportType | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [stage, setStage] = useState('building');
  const [attempt, setAttempt] = useState<{ current: number; total: number } | undefined>();
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!generating) return;
    const started = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [generating]);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const requestVersion = useRef(0);

  // 월간 외 탭은 선택 시 캐시 조회 API로 지연 불러온다.
  // 로딩 표시는 탭 클릭 핸들러에서 미리 켜고, effect는 예약된 조회만 수행한다.
  // 월간 초기값은 페이지의 query.data를 그대로 폴백으로 쓰므로 별도 동기화 effect가 필요 없다.
  useEffect(() => {
    if (loadingType === null || loadingType !== activeType) return;
    if (reportsByType[loadingType]) return;
    let cancelled = false;
    const current = requestVersion.current;
    void Promise.resolve().then(async () => {
      if (cancelled || requestVersion.current !== current) return;
      try {
        const result = await api.getAiBriefing({ type: loadingType });
        if (cancelled || requestVersion.current !== current) return;
        setReportsByType((previous) => ({ ...previous, [loadingType]: result }));
      } catch {
        if (cancelled || requestVersion.current !== current) return;
        setLoadError('AI 브리핑 상태를 불러오지 못했습니다.');
      } finally {
        if (cancelled || requestVersion.current !== current) return;
        setLoadingType(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadingType, activeType, reportsByType]);

  const queryBacked = activeType === query.data?.report_type ? query.data : null;
  const data = reportsByType[activeType] ?? queryBacked ?? null;
  const hasReport = Boolean(data?.report);
  const activeLabel = REPORT_TABS.find((tab) => tab.value === activeType)?.label ?? '월간';
  const isLoading =
    activeType === 'monthly'
      ? query.status === 'loading' && !data
      : loadingType === activeType && !data;
  const isQueryError =
    activeType === 'monthly' ? query.status === 'error' && !data : Boolean(loadError) && !data;

  const handleSelectType = (type: AiBriefingReportType) => {
    if (type === activeType || generating || refreshing || loadingType) return;
    requestVersion.current += 1;
    setGenerateError(null);
    setRefreshError(null);
    setLoadError(null);
    const hasLocal =
      Boolean(reportsByType[type]) || (type === query.data?.report_type && Boolean(query.data));
    setLoadingType(hasLocal || (type === 'monthly' && query.status === 'loading') ? null : type);
    setActiveType(type);
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (generating || refreshing || loadingType !== null) return;
    const index = REPORT_TABS.findIndex((tab) => tab.value === activeType);
    let nextIndex: number;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % REPORT_TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + REPORT_TABS.length) % REPORT_TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = REPORT_TABS.length - 1;
    else return;
    event.preventDefault();
    const next = REPORT_TABS[nextIndex];
    handleSelectType(next.value);
    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`#briefing-tab-${next.value}`)?.focus();
  };

  const handleRetryLoad = () => {
    if (activeType === 'monthly') {
      void query.reload();
      return;
    }
    requestVersion.current += 1;
    setReportsByType((previous) => {
      const next = { ...previous };
      delete next[activeType];
      return next;
    });
    setLoadError(null);
    setLoadingType(activeType);
  };

  const handleRefresh = async () => {
    if (refreshing || generating || isLoading || loadingType !== null) return;
    setRefreshing(true);
    setRefreshError(null);
    try {
      const [result] = await Promise.all([
        api.getAiBriefing({ type: activeType }),
        activeType === 'monthly' ? onMonthlyRefresh?.() : undefined,
      ]);
      setReportsByType((previous) => ({ ...previous, [activeType]: result }));
      setLoadError(null);
    } catch {
      setRefreshError('AI 브리핑을 새로고침하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleGenerate = async () => {
    if (generating || refreshing || isLoading || isQueryError || loadingType === activeType) return;
    setElapsed(0);
    setStage('building');
    setAttempt(undefined);
    setGenerating(true);
    setGenerateError(null);
    try {
      const result = await api.generateAiBriefing({
        type: activeType,
        force: hasReport,
      }, (nextStage, nextAttempt) => { setStage(nextStage); setAttempt(nextAttempt); });
      setReportsByType((previous) => ({ ...previous, [activeType]: result }));
    } catch (e) {
      setGenerateError(e instanceof Error ? e.message : 'AI 자산 브리핑 생성에 실패했습니다.');
    } finally {
      setGenerating(false);
    }
  };

  const badge = data?.source ? SOURCE_BADGE[data.source] : null;
  const comparison = activeType === 'monthly' ? data?.monthly_comparison : null;
  const changes = comparison ? [
    { title: '수입', current: BigInt(comparison.current_income), previous: BigInt(comparison.previous_income) },
    { title: '실소비', current: BigInt(comparison.current_expense), previous: BigInt(comparison.previous_expense) },
    { title: '수입 − 실소비', current: BigInt(comparison.current_income) - BigInt(comparison.current_expense), previous: BigInt(comparison.previous_income) - BigInt(comparison.previous_expense) },
  ] : [];

  return (
    <Card className={styles.card}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        <h3 className="section-title !mb-0 order-1">AI {activeLabel} 자산 브리핑</h3>

        <div className="order-2 flex shrink-0 flex-nowrap gap-2 sm:order-3">
          <button type="button" onClick={handleRefresh} disabled={refreshing || generating || isLoading || loadingType !== null}
            className="btn btn-secondary min-h-11 whitespace-nowrap px-2 text-xs">
            {refreshing ? '조회 중...' : '새로고침 ↻'}
          </button>
        <button
          type="button"
          onClick={handleGenerate}
          disabled={generating || refreshing || isLoading || isQueryError || loadingType === activeType}
          className="order-2 min-h-11 shrink-0 whitespace-nowrap rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-50 sm:order-3"
        >
          {generating ? '분석 중...' : hasReport ? '새로 분석' : 'AI 분석 생성'}
        </button>
        </div>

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

      {generating && <p role="status" className="mb-3 text-sm text-gray-600">
        {({ building: '집계 데이터 준비 중', cache: '캐시 확인 중', gemini: 'Gemini 분석 시도 중', ollama: '로컬 모델 분석 시도 중', template: '규칙 기반 요약 생성 중' } as Record<string, string>)[stage] ?? '분석 진행 중'}{stage === 'gemini' && attempt ? ` (${attempt.current}/${attempt.total})` : ''} · {elapsed}초 경과
      </p>}
      {refreshError && <p role="alert" className="mb-3 text-sm text-red-700">{refreshError}</p>}

      <div role="tablist" aria-label="AI 브리핑 유형" className="mb-3 flex flex-wrap gap-1.5">
        {REPORT_TABS.map((tab) => {
          const selected = tab.value === activeType;
          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              id={`briefing-tab-${tab.value}`}
              aria-controls="briefing-panel"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onKeyDown={handleTabKeyDown}
              onClick={() => handleSelectType(tab.value)}
              disabled={generating || refreshing}
              aria-disabled={generating || refreshing || loadingType !== null}
              className={`min-h-11 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors aria-disabled:opacity-50 ${
                selected
                  ? 'border-gray-900 bg-gray-900 text-white'
                  : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-100'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div id="briefing-panel" role="tabpanel" aria-labelledby={`briefing-tab-${activeType}`}>
      {monthlyContent && <div hidden={activeType !== 'monthly'}>{monthlyContent}</div>}
      {generateError && (
        <p
          role="alert"
          className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
        >
          {generateError}
        </p>
      )}

      {isLoading ? (
        <div role="status" aria-label="AI 브리핑 캐시 조회 중">
          <DashboardPlaceholder className="h-16" />
        </div>
      ) : isQueryError ? (
        <DashboardQueryError
          message={activeType === 'monthly' ? 'AI 브리핑 상태를 불러오지 못했습니다.' : loadError ?? 'AI 브리핑 상태를 불러오지 못했습니다.'}
          onRetry={handleRetryLoad}
          retryClassName="!min-h-11"
        />
      ) : !data?.report ? (
        <p className="rounded-lg bg-gray-50 px-4 py-3 text-sm leading-relaxed text-gray-700">
          아직 생성된 {data?.period_key ?? '이번 기간'} 브리핑이 없습니다. 상단의{' '}
          <strong>AI 브리핑 생성</strong> 버튼을 누르면 비식별 집계 데이터로{' '}
          {REPORT_EMPTY_HINT[activeType]}
        </p>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-gray-500">
            {activeType === 'monthly'
              ? `가계부 집계 월 ${data.period_key} 전체`
              : activeType === 'weekly'
                ? `주간 기준일 ${data.period_key}`
                : activeType === 'portfolio'
                  ? `포트폴리오 기준 월 ${data.period_key}`
                  : `세금 기준 월 ${data.period_key}`}
            {data.created_at && !Number.isNaN(Date.parse(data.created_at)) && (
              <> · 생성 {new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(data.created_at))}</>
            )}
          </p>
          {comparison && (
            <section>
              <h4 className="mb-1.5 text-xs font-semibold text-gray-700">핵심 변화</h4>
              <p className="mb-2 text-xs text-gray-500">
                <span className="inline-block">{comparison.current_start} ~ {comparison.current_end}</span>
                {' '}· 비교{' '}
                <span className="inline-block">{comparison.previous_start} ~ {comparison.previous_end}</span>
              </p>
              <ul className="space-y-1.5">
                {changes.map((change) => (
                  <li key={change.title} className="rounded-lg border border-gray-100 px-3 py-2 text-xs text-gray-700">
                    <strong>{change.title}</strong> {change.current.toLocaleString('ko-KR')}원
                    {' '}· 이전 {change.previous.toLocaleString('ko-KR')}원
                    {' '}· 차이 {(change.current - change.previous).toLocaleString('ko-KR')}원
                    <Link className="flex min-h-11 items-center text-indigo-700 underline" href={`/ledger/analysis?year=${comparison.current_start.slice(0, 4)}&month=${Number(comparison.current_start.slice(5, 7))}`}>가계부 분석</Link>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-gray-500">연결된 정산은 입금일과 관계없이 원거래에 반영됩니다. 가계부 분석은 월 전체 기준입니다.</p>
            </section>
          )}
          {activeType === 'monthly' && !comparison && (
            <p className="text-xs text-gray-500">비교 정보가 없는 브리핑입니다. 새로 분석하면 비교 구간을 확인할 수 있습니다.</p>
          )}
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
      </div>
    </Card>
  );
}
