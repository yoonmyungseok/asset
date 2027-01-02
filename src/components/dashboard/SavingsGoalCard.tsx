'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '@/lib/api/client';
import type { SavingsGoalPurpose, SavingsGoalResponse, SavingsCoachResponse } from '@/types/api';
import { DashboardPlaceholder, DashboardQueryError } from './DashboardLoadState';
import type { DashboardQuery } from './useDashboardQuery';

const DEFAULT_TARGET = '100000000';
const MAX_SUMMARY_ACCOUNTS = 2;
const PURPOSE_OPTIONS: Array<{ value: SavingsGoalPurpose | ''; label: string }> = [
  { value: '', label: '선택 안 함' },
  { value: 'housing', label: '주택 자금' },
  { value: 'retirement', label: '노후·은퇴 자금' },
  { value: 'emergency', label: '비상금' },
  { value: 'family', label: '결혼·자녀 자금' },
  { value: 'general', label: '일반 자산 증식' },
];
const PURPOSE_LABELS: Record<SavingsGoalPurpose, string> = {
  housing: '주택 자금',
  retirement: '노후·은퇴 자금',
  emergency: '비상금',
  family: '결혼·자녀 자금',
  general: '일반 자산 증식',
};
const wonFormat = new Intl.NumberFormat('ko-KR');
const fieldClass = 'min-h-11 w-full min-w-0 appearance-none rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 disabled:bg-gray-50';
const selectClass = 'min-h-11 w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 disabled:bg-gray-50';

function won(amount: string) {
  return `${wonFormat.format(BigInt(amount))}원`;
}

function formatMonth(month: string) {
  const [year, number] = month.split('-').map(Number);
  return `${year}년 ${number}월`;
}

function GoalSettingsForm({ data, onCancel, onSaved }: {
  data: SavingsGoalResponse;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState(data.goal?.target_amount ?? DEFAULT_TARGET);
  const [month, setMonth] = useState(data.goal?.target_month ?? '');
  const [purpose, setPurpose] = useState<SavingsGoalPurpose | ''>(data.goal?.purpose ?? '');
  const [accountIds, setAccountIds] = useState(() => {
    const unavailable = new Set(data.unavailable_account_ids);
    return new Set(data.goal?.account_ids.filter((id) => !unavailable.has(id)));
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amountInput = useRef<HTMLInputElement>(null);

  useEffect(() => { amountInput.current?.focus(); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (accountIds.size === 0) {
      setError('포함할 계좌를 하나 이상 선택해 주세요.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await api.saveSavingsGoal({
        target_amount: amount,
        target_month: month,
        account_ids: [...accountIds],
        purpose: purpose || null,
      });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '목표를 저장하지 못했습니다.');
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} aria-label="목표 설정" className="mt-4 space-y-3 border-t border-indigo-100 pt-4">
      <fieldset disabled={saving} className="min-w-0 space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block min-w-0 space-y-1 text-sm font-medium">
            목표 금액 (원)
            <input ref={amountInput} className={fieldClass} inputMode="numeric" pattern="[1-9][0-9]{0,14}"
              title="1원 이상 15자리 이하의 숫자" required value={amount} onChange={(event) => setAmount(event.target.value)} />
          </label>
          <label className="block min-w-0 space-y-1 text-sm font-medium">
            목표월
            <input className={fieldClass} type="month" min={data.as_of_date.slice(0, 7)} max="9999-12"
              required value={month} onChange={(event) => setMonth(event.target.value)} />
          </label>
        </div>
        <label className="block min-w-0 space-y-1 text-sm font-medium">
          목표 목적 (선택)
          <select
            className={selectClass}
            value={purpose}
            onChange={(event) => setPurpose(event.target.value as SavingsGoalPurpose | '')}
          >
            {PURPOSE_OPTIONS.map((option) => (
              <option key={option.value || 'none'} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="min-w-0">
          <legend className="mb-1 text-sm font-medium">포함할 계좌</legend>
          {data.accounts.length ? (
            <div className="max-h-56 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200 bg-white px-3">
              {data.accounts.map((account) => (
                <label key={account.id} className="flex min-h-11 items-center gap-2 py-2 text-sm">
                  <input type="checkbox" checked={accountIds.has(account.id)} className="size-4 shrink-0 accent-indigo-700"
                    onChange={(event) => {
                      const next = new Set(accountIds);
                      if (event.target.checked) next.add(account.id);
                      else next.delete(account.id);
                      setAccountIds(next);
                    }} />
                  <span className="min-w-0 break-words">{account.name} <span className="text-xs text-gray-600">· {account.type_name}</span></span>
                </label>
              ))}
            </div>
          ) : (
            <Link href="/investment" className="text-sm text-indigo-800 underline">포함할 계좌를 먼저 등록해 주세요.</Link>
          )}
        </fieldset>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn btn-primary min-h-11" disabled={data.accounts.length === 0}>
            {saving ? '저장 중…' : '목표 저장'}
          </button>
          <button type="button" className="btn btn-secondary min-h-11" onClick={onCancel}>취소</button>
        </div>
      </fieldset>
    </form>
  );
}

function GoalProgress({ data }: { data: SavingsGoalResponse }) {
  const [showAllAccounts, setShowAllAccounts] = useState(false);
  const { goal, progress } = data;
  if (!goal) return <p className="text-sm text-gray-700">목표월과 계좌를 선택하면 1억 원까지 필요한 월 적립액을 볼 수 있습니다.</p>;
  if (!progress) return <p role="status" className="text-sm text-amber-800">포함 계좌 중 사용할 수 없는 계좌가 있습니다. 목표 설정에서 계좌를 다시 선택해 주세요.</p>;

  const names = data.accounts.filter((account) => goal.account_ids.includes(account.id)).map((account) => account.name);
  const hasManyAccounts = names.length > MAX_SUMMARY_ACCOUNTS;
  const summaryNames = hasManyAccounts
    ? `${names.slice(0, MAX_SUMMARY_ACCOUNTS).join(', ')} 외 ${names.length - MAX_SUMMARY_ACCOUNTS}개`
    : names.join(', ');
  const forecasts = {
    estimated: progress.estimated_month ? formatMonth(progress.estimated_month) : '계산 중',
    reached: '목표 달성',
    insufficient_history: '적립 기록 부족',
    non_positive_pace: '현재 속도로 산정 불가',
    out_of_range: '계산 범위 초과',
  };
  const late = progress.estimated_month !== null && progress.estimated_month > goal.target_month;
  const monthsDone = goal.target_month <= data.as_of_date.slice(0, 7);
  const requiredAmount = progress.required_monthly_amount ?? (progress.forecast === 'reached' ? '0' : null);

  return (
    <div className="space-y-3">
      <div className="text-xs text-gray-600">
        <p className="break-words">
          {goal.purpose && <span className="mr-1.5 inline-block rounded bg-indigo-100 px-1.5 py-0.5 font-medium text-indigo-800">{PURPOSE_LABELS[goal.purpose]}</span>}
          목표월 {formatMonth(goal.target_month)} ·{' '}
          {hasManyAccounts && !showAllAccounts ? (
            <>
              <span className="sm:hidden">{summaryNames}</span>
              <span className="hidden sm:inline">{names.join(', ')}</span>
            </>
          ) : (
            <span>{names.join(', ')}</span>
          )}
        </p>
        {hasManyAccounts && (
          <button
            type="button"
            className="inline-flex min-h-11 items-center pr-2 text-xs font-medium text-indigo-800 underline sm:hidden"
            aria-expanded={showAllAccounts}
            onClick={() => setShowAllAccounts((prev) => !prev)}
          >
            {showAllAccounts ? '계좌 목록 접기' : `포함 계좌 ${names.length}개 전체 보기`}
          </button>
        )}
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <p className="min-w-0 break-words text-lg font-semibold text-gray-900">{won(progress.current_amount)} <span className="text-sm font-normal text-gray-600">/ {won(goal.target_amount)}</span></p>
        <p className="text-sm font-semibold tabular-nums text-indigo-800">{progress.progress_percent.toLocaleString('ko-KR')}%</p>
      </div>
      <progress className="block h-2 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-indigo-100 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-indigo-600 [&::-moz-progress-bar]:bg-indigo-600"
        aria-label="목표 달성률" max={100} value={Math.min(progress.progress_percent, 100)} />
      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="min-w-0 rounded-lg bg-white px-3 py-2">
          <dt className="text-xs text-gray-600">남은 금액</dt>
          <dd className="break-words text-sm font-semibold tabular-nums">{won(progress.remaining_amount)}</dd>
        </div>
        <div className="min-w-0 rounded-lg bg-white px-3 py-2">
          <dt className="text-xs text-gray-600">필요 월 적립액</dt>
          <dd className="break-words text-sm font-semibold tabular-nums">{requiredAmount === null ? '남은 적립월 없음' : won(requiredAmount)}</dd>
        </div>
        <div className="min-w-0 rounded-lg bg-white px-3 py-2">
          <dt className="text-xs text-gray-600">예상 달성월</dt>
          <dd className="break-words text-sm font-semibold">{forecasts[progress.forecast]}</dd>
          {late && <p className="text-xs text-amber-800">설정한 목표월보다 늦을 전망</p>}
        </div>
      </dl>
      {monthsDone && progress.forecast !== 'reached' && (
        <p className="text-xs text-amber-800">목표월까지 남은 금액을 확인하거나 목표월을 변경할 수 있습니다.</p>
      )}
      <p className="text-xs leading-relaxed text-gray-600">
        {data.as_of_date} 기준 · 월 적립은 다음 달부터, 투자 수익률은 0%로 가정합니다.
        {progress.monthly_pace !== null && <> 최근 완료 3개월의 계좌이체 기준 월 순적립 {won(progress.monthly_pace)}.</>}
        {progress.forecast === 'insufficient_history' && <> 목표 계좌의 안팎으로 이동한 이체 기록이 최근 완료 3개월에 모두 있으면 전망을 계산합니다.</>}
      </p>
    </div>
  );
}

export function SavingsGoalCard({ query, coach }: { query: DashboardQuery<SavingsGoalResponse>; coach: DashboardQuery<SavingsCoachResponse> }) {
  const [editing, setEditing] = useState(false);
  const [coachError, setCoachError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const closeForm = () => {
    setEditing(false);
    settingsButton.current?.focus();
  };

  const amount = query.data?.goal?.target_amount ?? DEFAULT_TARGET;
  const targetLabel = amount === DEFAULT_TARGET ? '1억 원' : won(amount);

  return (
    <section aria-labelledby="savings-goal-heading" className="mb-4 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3 sm:p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h4 id="savings-goal-heading" className="min-w-0 break-words font-semibold text-gray-900">{targetLabel} 모으기</h4>
        {query.data && (
          <button ref={settingsButton} type="button" className="btn btn-secondary min-h-11" aria-expanded={editing}
            onClick={() => setEditing(true)}>
            {query.data.goal ? '목표 수정' : '목표 설정'}
          </button>
        )}
      </div>
      {query.status === 'loading' && <div role="status" aria-label="목표 조회 중"><DashboardPlaceholder className="h-16" /></div>}
      {query.status === 'error' && <DashboardQueryError message="목표를 불러오지 못했습니다." onRetry={query.reload} retryClassName="!min-h-11" />}
      {query.status === 'success' && query.data && <GoalProgress data={query.data} />}
      {query.status === 'success' && query.data?.goal && query.data.progress && (
        <section className="mt-4 space-y-2 border-t border-indigo-100 pt-4" aria-label="월간 행동 제안">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h5 className="text-sm font-semibold">월간 행동 제안</h5>
            <button type="button" className="btn btn-secondary min-h-11" disabled={creating} onClick={async () => {
              setCreating(true); setCoachError(null);
              try { await api.createSavingsCoach(); await coach.reload(); }
              catch (error) { setCoachError(error instanceof Error ? error.message : '행동 제안을 만들지 못했습니다.'); }
              finally { setCreating(false); }
            }}>{creating ? '준비 중…' : '다음 달 행동 제안'}</button>
          </div>
          {coachError && <p role="alert" className="text-sm text-red-700">{coachError}</p>}
          {coach.status === 'error' && <DashboardQueryError message="행동 제안을 불러오지 못했습니다." onRetry={coach.reload} />}
          {[coach.data?.current_proposal, coach.data?.proposal].filter((proposal) => proposal != null).map((proposal) => <div key={proposal.action_month} className="rounded-lg bg-white p-3 text-sm">
            <p className="font-semibold">{formatMonth(proposal.action_month)}에 실천</p>
            <ul className="mt-2 space-y-2">{proposal.actions.map((action) => <li key={action.category}>
              {action.category} 지출을 예산 {won(action.budget)} 이내로 관리하고, 남은 금액을 목표 계좌에 적립해 보세요.
              <span className="block text-xs text-gray-600">{formatMonth(proposal.baseline_month)} 실소비 {won(action.spent)} · 예산보다 {won(action.overrun)} 초과</span>
            </li>)}</ul>
            <Link className="mt-1 inline-flex min-h-11 items-center pr-2 text-xs font-medium text-indigo-800 underline" href={`/ledger/analysis?year=${proposal.baseline_month.slice(0, 4)}&month=${Number(proposal.baseline_month.slice(5, 7))}`}>가계부 분석 보기</Link>
          </div>)}
          {coach.data?.comparison && <div className="rounded-lg bg-white p-3 text-sm">
            <p className="font-semibold">{formatMonth(coach.data.comparison.month)} 적립 확인</p>
            <p className="mt-1 text-xs text-gray-600">이전 제안 · {coach.data.comparison.actions.map((action) => action.category).join(', ')} 예산 관리</p>
            {coach.data.comparison.status === 'accounts_changed' ? <p className="mt-1">목표 계좌가 변경되어 비교를 보류했습니다.</p> : coach.data.comparison.difference === null ? <p className="mt-1">기준월 또는 실행월에 확인 가능한 이체 기록이 부족합니다.</p> : <p className="mt-1">{coach.data.comparison.baseline_month && `${formatMonth(coach.data.comparison.baseline_month)} `}순이체 {won(coach.data.comparison.baseline!)} → {won(coach.data.comparison.actual!)} · {BigInt(coach.data.comparison.difference) > 0n ? '증가' : BigInt(coach.data.comparison.difference) < 0n ? '감소' : '변화 없음'} {won((BigInt(coach.data.comparison.difference) < 0n ? -BigInt(coach.data.comparison.difference) : BigInt(coach.data.comparison.difference)).toString())}</p>}
            <p className="mt-1 text-xs text-gray-600">목표 계좌 안팎의 기록된 이체 기준입니다. 일회성 이체도 포함되며 행동의 효과로 단정할 수 없습니다.</p>
          </div>}
        </section>
      )}
      {editing && query.data && <GoalSettingsForm data={query.data} onCancel={closeForm} onSaved={() => {
        closeForm();
        void query.reload();
        void coach.reload();
      }} />}
    </section>
  );
}
