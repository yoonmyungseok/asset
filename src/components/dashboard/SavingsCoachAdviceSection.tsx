'use client';

import { useState } from 'react';
import { api } from '@/lib/api/client';
import type {
  SavingsCoachAdviceResponse,
  SavingsCoachPaceStatus,
  SavingsGoalResponse,
} from '@/types/api';
import { DashboardPlaceholder, DashboardQueryError } from './DashboardLoadState';
import type { DashboardQuery } from './useDashboardQuery';

const PACE_STATUS_BADGE: Record<SavingsCoachPaceStatus, { label: string; className: string }> = {
  ahead: { label: '앞선 페이스', className: 'bg-emerald-100 text-emerald-800' },
  on_track: { label: '순항 중', className: 'bg-indigo-100 text-indigo-800' },
  behind: { label: '속도 보완 필요', className: 'bg-amber-100 text-amber-900' },
  reached: { label: '목표 달성', className: 'bg-emerald-100 text-emerald-800' },
  insufficient_data: { label: '기록 보완 필요', className: 'bg-gray-100 text-gray-700' },
};

function formatSourceLabel(response: SavingsCoachAdviceResponse): string {
  if (response.source === 'gemini') {
    return response.model ? `Gemini (${response.model})` : 'Gemini';
  }
  if (response.source === 'ollama') {
    return response.model ? `로컬 AI (${response.model})` : '로컬 AI';
  }
  return '규칙 기반 요약(템플릿)';
}

function formatTimestamp(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

type GeneratedAdviceState = {
  response: SavingsCoachAdviceResponse;
  goalSignature: string;
  baseAdviceData: SavingsCoachAdviceResponse | null;
};

function getGoalSignature(goal: SavingsGoalResponse['goal']): string | null {
  if (!goal) return null;
  const sortedIds = [...goal.account_ids].sort((a, b) => a - b);
  return JSON.stringify({
    target_amount: goal.target_amount,
    target_month: goal.target_month,
    account_ids: sortedIds,
    purpose: goal.purpose ?? null,
  });
}

export function SavingsCoachAdviceSection({
  goalQuery,
  adviceQuery,
}: {
  goalQuery: DashboardQuery<SavingsGoalResponse>;
  adviceQuery: DashboardQuery<SavingsCoachAdviceResponse>;
}) {
  const [generated, setGenerated] = useState<GeneratedAdviceState | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasValidGoal = Boolean(goalQuery.data?.goal && goalQuery.data?.progress);
  const goalSignature = getGoalSignature(goalQuery.data?.goal ?? null);
  const isGoalChanged =
    generated !== null &&
    goalSignature !== null &&
    generated.goalSignature !== goalSignature;
  // 새로고침(adviceQuery.data 갱신/로딩) 또는 목표 변경 시 이전 로컬 생성 결과를 stale로 취급한다.
  const isGeneratedFresh =
    generated !== null &&
    !isGoalChanged &&
    generated.baseAdviceData === adviceQuery.data &&
    adviceQuery.status !== 'loading';
  const current = isGeneratedFresh ? generated.response : adviceQuery.data;
  const advice = current?.advice ?? null;

  async function handleGenerate(force: boolean) {
    if (generating || !hasValidGoal || !goalSignature) return;
    setGenerating(true);
    setError(null);
    const baseAdviceData = adviceQuery.data;
    try {
      const response = await api.generateSavingsCoachAdvice({ force });
      setGenerated({ response, goalSignature, baseAdviceData });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'AI 조언을 생성하지 못했습니다.');
    } finally {
      setGenerating(false);
    }
  }

  return (
    <section
      aria-labelledby="savings-coach-advice-heading"
      className="mb-4 rounded-xl border border-gray-200 bg-white p-3 sm:p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h4 id="savings-coach-advice-heading" className="font-semibold text-gray-900">
            AI 목표 코치 조언
          </h4>
          <p className="text-xs text-gray-600">
            비식별 목표 진행률·예산 초과·이체 흐름을 바탕으로 맞춤 조언을 제공합니다.
          </p>
        </div>
        {hasValidGoal && (
          <button
            type="button"
            className="btn btn-primary min-h-11"
            disabled={generating}
            onClick={() => {
              void handleGenerate(Boolean(advice));
            }}
          >
            {generating ? '조언 생성 중…' : advice ? '다시 생성' : 'AI 조언 받기'}
          </button>
        )}
      </div>

      {!hasValidGoal && goalQuery.status === 'success' && (
        <p className="text-sm text-gray-600">
          목표 금액·목표월과 활성 계좌를 설정하면 AI 조언을 받을 수 있습니다.
        </p>
      )}

      {hasValidGoal && adviceQuery.status === 'loading' && !current && (
        <div role="status" aria-label="저장된 AI 조언 확인 중">
          <DashboardPlaceholder className="h-20" />
        </div>
      )}

      {hasValidGoal && adviceQuery.status === 'error' && !current && (
        <DashboardQueryError
          message="저장된 AI 조언을 불러오지 못했습니다."
          onRetry={adviceQuery.reload}
          retryClassName="!min-h-11"
        />
      )}

      {error && (
        <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {hasValidGoal && generating && !advice && (
        <div role="status" aria-live="polite" className="space-y-2 py-2">
          <p className="text-sm text-gray-600">목표 진행률과 최근 가계부 흐름을 분석하고 있습니다…</p>
          <DashboardPlaceholder className="h-24" />
        </div>
      )}

      {hasValidGoal && !generating && !advice && adviceQuery.status === 'success' && (
        <p className="rounded-lg bg-gray-50 px-3 py-3 text-sm text-gray-700">
          아직 이번 달 생성된 AI 조언이 없습니다. <strong>AI 조언 받기</strong> 버튼을 누르면 현재 목표와
          최근 예산·적립 흐름을 분석해 조언을 생성합니다.
        </p>
      )}

      {advice && current && (
        <div className="space-y-3" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`rounded-full px-2.5 py-0.5 font-medium ${PACE_STATUS_BADGE[advice.pace_status].className}`}
            >
              {PACE_STATUS_BADGE[advice.pace_status].label}
            </span>
            <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-gray-700">
              {formatSourceLabel(current)}
            </span>
            {current.cached && (
              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-600">캐시됨</span>
            )}
            {formatTimestamp(current.created_at) && (
              <span className="text-gray-500">{formatTimestamp(current.created_at)} 기준</span>
            )}
          </div>

          <div className="rounded-lg bg-indigo-50/50 p-3">
            <p className="font-semibold text-gray-900">{advice.headline}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-gray-700">{advice.summary}</p>
          </div>

          <div>
            <h5 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-600">
              우선 실천 항목
            </h5>
            <ol className="space-y-2">
              {advice.action_items.map((item, index) => (
                <li
                  key={`${item.priority}-${index}`}
                  className="rounded-lg border border-gray-100 bg-gray-50/70 p-3 text-sm"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-gray-900">
                      {index + 1}. {item.title}
                    </span>
                    {item.expected_monthly_effect && (
                      <span className="rounded bg-indigo-100 px-2 py-0.5 text-xs font-medium text-indigo-800">
                        {item.expected_monthly_effect}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 leading-relaxed text-gray-700">{item.detail}</p>
                </li>
              ))}
            </ol>
          </div>

          {advice.watchouts.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-sm">
              <h5 className="mb-1 text-xs font-semibold text-amber-900">함께 확인할 점</h5>
              <ul className="list-disc space-y-1 pl-4 text-amber-950">
                {advice.watchouts.map((note, index) => (
                  <li key={index}>{note}</li>
                ))}
              </ul>
            </div>
          )}

          <p className="text-xs text-gray-500">{advice.disclaimer}</p>
        </div>
      )}
    </section>
  );
}
