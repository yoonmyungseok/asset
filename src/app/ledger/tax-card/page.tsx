'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import type { TaxCardTracker } from '@/types/api';
import { formatMoney } from '@/lib/utils/format';
import { TAX_CARD_2027_DRAFT } from '@/lib/data/tax-card-rules-2027';
import { TAX_DEDUCTION_TAGS } from '@/lib/utils/tax-deduction-tags';
import { HometaxReconcileSection } from '@/components/ledger/HometaxReconcileSection';
import { TaxSavingSimulatorSection } from '@/components/ledger/TaxSavingSimulatorSection';

const DEFAULT_YEAR = 2027;

function toPercent(rate: string): number {
  const value = Number(rate) * 100;
  return Number.isFinite(value) ? value : 0;
}

export default function TaxCardPage() {
  const [year, setYear] = useState(DEFAULT_YEAR);
  const [data, setData] = useState<TaxCardTracker | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [salaryInput, setSalaryInput] = useState('');
  const [childCountInput, setChildCountInput] = useState('0');
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async (targetYear: number) => {
    setLoading(true);
    try {
      const result = await api.getTaxCardTracker(targetYear);
      setData(result);
      setError(null);
      setSalaryInput(result.total_salary == null ? '' : String(result.total_salary));
      setChildCountInput(String(result.child_count ?? 0));
    } catch (err) {
      setData(null);
      setError(err instanceof Error ? err.message : '집계 데이터를 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getTaxCardTracker(year)
      .then((result) => {
        if (!active) return;
        setData(result);
        setError(null);
        setSalaryInput(result.total_salary == null ? '' : String(result.total_salary));
        setChildCountInput(String(result.child_count ?? 0));
      })
      .catch((err) => {
        if (!active) return;
        setData(null);
        setError(err instanceof Error ? err.message : '집계 데이터를 불러오지 못했습니다.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [year]);

  const handleSaveProfile = async () => {
    const trimmedSalary = salaryInput.replace(/,/g, '').trim();
    const childCount = Number.parseInt(childCountInput.trim() || '0', 10);
    if (Number.isNaN(childCount) || childCount < 0 || childCount > 10) {
      alert('공제 대상 자녀 수는 0~10 사이의 정수로 입력해 주세요.');
      return;
    }

    const payload: { year: number; total_salary?: number; child_count: number } = {
      year,
      child_count: childCount,
    };
    if (trimmedSalary !== '') {
      const totalSalary = Number.parseInt(trimmedSalary, 10);
      if (Number.isNaN(totalSalary) || totalSalary < 0) {
        alert('총급여는 0 이상의 숫자로 입력해 주세요.');
        return;
      }
      payload.total_salary = totalSalary;
    }

    setSaving(true);
    try {
      await api.updateTaxProfile(payload);
      await loadData(year);
    } catch (err) {
      alert(err instanceof Error ? err.message : '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const progress = data ? toPercent(data.progress_rate) : 0;
  const barWidth = Math.min(progress, 100);
  const maxMonthly = data
    ? Math.max(1, ...data.monthly.map((row) => Number(row.eligible)))
    : 1;

  return (
    <div className="w-full min-h-screen bg-[#121316] p-4 pb-[calc(7.2rem+max(12px,env(safe-area-inset-bottom,0px)))] lg:p-6 lg:pb-6 font-sans text-gray-200 overflow-x-hidden">
      <header className="mb-6 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-bold tracking-tight text-white lg:text-2xl">
          연말정산 카드 트래커
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="number"
            value={year}
            min={2000}
            max={2100}
            onChange={(e) => {
              setLoading(true);
              setYear(Number.parseInt(e.target.value, 10) || DEFAULT_YEAR);
            }}
            className="w-24 rounded-xl border border-[#272a33] bg-[#1a1c22] px-3 py-2 text-sm text-gray-200 outline-none focus:border-blue-500"
            aria-label="귀속 연도"
          />
          <span className="text-sm text-gray-400">귀속연도</span>
          <Link
            href="/ledger/analysis"
            className="flex items-center gap-1 rounded-xl border border-[#272a33] bg-[#1a1c22] px-3.5 py-2 text-sm font-semibold text-gray-300 transition-colors hover:bg-[#252834] hover:text-white"
          >
            가계부 분석
          </Link>
        </div>
      </header>

      {loading && !data && !error ? (
        <div className="flex min-h-[40vh] items-center justify-center text-sm text-gray-400">
          집계 데이터를 불러오는 중...
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-red-900 bg-red-950/40 p-6 text-sm text-red-300">
          <p className="font-semibold">데이터를 불러오지 못했습니다.</p>
          <p className="mt-1 text-red-400">{error}</p>
          {error.includes('기준표') && (
            <p className="mt-2 text-gray-400">
              터미널에서 <code className="rounded bg-black/40 px-1.5 py-0.5">npm run db:seed</code>를
              실행해 2027년 기준표를 먼저 넣어주세요.
            </p>
          )}
        </div>
      ) : (
        data && (
          <div className="space-y-4">
            <section className="rounded-2xl border border-[#272a33] bg-[#1a1c22] p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <label className="flex-1 text-sm text-gray-400">
                  총급여 (원)
                  <input
                    type="text"
                    inputMode="numeric"
                    value={salaryInput}
                    onChange={(e) => setSalaryInput(e.target.value)}
                    placeholder="예: 50000000"
                    className="mt-1 block w-full rounded-xl border border-[#272a33] bg-[#121316] px-3.5 py-2 text-base text-white outline-none focus:border-blue-500"
                  />
                </label>
                <label className="w-full text-sm text-gray-400 sm:w-36">
                  공제 대상 자녀 수
                  <input
                    type="number"
                    min={0}
                    max={10}
                    step={1}
                    value={childCountInput}
                    onChange={(e) => setChildCountInput(e.target.value)}
                    aria-label="공제 대상 자녀 수"
                    className="mt-1 block w-full rounded-xl border border-[#272a33] bg-[#121316] px-3.5 py-2 text-base text-white outline-none focus:border-blue-500"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleSaveProfile}
                  disabled={saving}
                  className="rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
                >
                  {saving ? '저장 중...' : '저장'}
                </button>
              </div>
              <p className="mt-2 text-xs text-gray-500">
                시작선 = 총급여 × 25%. 자녀 수별 기본한도·추가한도는 2027년 귀속 확정 법령 기준입니다.
              </p>
            </section>

            <section className="rounded-2xl border border-[#272a33] bg-[#1a1c22] p-5">
              <div className="flex items-baseline justify-between">
                <h2 className="text-sm font-semibold text-gray-300">25% 시작선 진행률</h2>
                <span className="text-2xl font-bold text-white">{progress.toFixed(1)}%</span>
              </div>
              <div className="relative mt-3 h-4 overflow-hidden rounded-full bg-[#121316]">
                <div
                  className={`h-full rounded-full transition-all ${progress >= 100 ? 'bg-emerald-500' : 'bg-blue-500'}`}
                  style={{ width: `${barWidth}%` }}
                />
              </div>
              <div className="mt-2 flex justify-between text-xs text-gray-500">
                <span>누적 {formatMoney(data.eligible_total)}</span>
                <span>시작선 {formatMoney(data.threshold)}</span>
              </div>
              {data.total_salary == null && (
                <p className="mt-2 text-xs text-amber-400">
                  총급여를 입력하면 시작선과 예상 공제액이 계산됩니다.
                </p>
              )}
            </section>

            {data.scenario && (() => {
              const { scenario } = data;
              const style =
                scenario.phase === 'after_threshold'
                  ? {
                      box: 'border-emerald-500/35 bg-emerald-950/25',
                      badge: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
                      label: `체크카드·현금영수증 우선 (${scenario.debit_cash_rate_percent}%)`,
                    }
                  : scenario.phase === 'before_threshold'
                    ? {
                        box: 'border-blue-500/35 bg-blue-950/25',
                        badge: 'bg-blue-500/20 text-blue-300 border-blue-500/40',
                        label: `신용카드 우선 (${scenario.credit_rate_percent}%)`,
                      }
                    : scenario.phase === 'limit_reached'
                      ? {
                          box: 'border-indigo-500/35 bg-indigo-950/25',
                          badge: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
                          label: '총 공제한도 도달',
                        }
                      : {
                          box: 'border-[#272a33] bg-[#1a1c22]',
                          badge: 'bg-[#252834] text-gray-300 border-[#343846]',
                          label: '총급여 입력 대기',
                        };

              return (
                <section className={`rounded-2xl border p-5 ${style.box}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-white">카드 전환 시나리오 안내</h2>
                    <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${style.badge}`}>
                      {style.label}
                    </span>
                  </div>
                  <p className="mt-2 text-sm text-gray-200">{scenario.summary}</p>
                  {scenario.phase !== 'salary_required' && (
                    <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                      <div className="rounded-xl border border-[#272a33]/80 bg-[#121316]/60 px-3 py-2">
                        <div className="text-gray-400">시작선까지 남은 금액</div>
                        <div className="mt-0.5 text-sm font-bold text-white">
                          {formatMoney(scenario.remaining_to_threshold)}
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#272a33]/80 bg-[#121316]/60 px-3 py-2">
                        <div className="text-gray-400">총 한도 잔여(기본+추가)</div>
                        <div className="mt-0.5 text-sm font-bold text-white">
                          {formatMoney(scenario.remaining_deduction_limit)}
                        </div>
                      </div>
                    </div>
                  )}
                  <p className="mt-2 text-[11px] text-gray-400">
                    참고: 초과분 비례배분 단순화 가정치 기준 안내입니다. 전통시장·도서공연 추가한도 항목은 별도 공제율이 적용됩니다.
                  </p>
                </section>
              );
            })()}

            <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                { label: '공제대상 누적', value: formatMoney(data.eligible_total), sub: null, draft: false },
                { label: '시작선 초과분', value: formatMoney(data.over_threshold), sub: null, draft: false },
                {
                  label: '예상 공제액 (한도 적용)',
                  value: data.total_salary == null ? '-' : formatMoney(data.expected_deduction),
                  sub: null,
                  draft: false,
                },
                {
                  label: '기본 한도',
                  value: data.base_limit == null ? '-' : formatMoney(data.base_limit),
                  sub: data.base_limit_label,
                  draft: data.status === 'draft-assumption',
                },
              ].map((card) => (
                <div key={card.label} className="rounded-2xl border border-[#272a33] bg-[#1a1c22] p-4">
                  <div className="flex items-center justify-between gap-1.5 text-xs text-gray-500">
                    <span>{card.label}</span>
                    {card.draft && (
                      <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                        가정치
                      </span>
                    )}
                  </div>
                  <div className="mt-1 truncate text-lg font-bold text-white">{card.value}</div>
                  {card.sub && (
                    <div className="mt-1 truncate text-[11px] text-gray-400" title={card.sub}>
                      {card.sub}
                    </div>
                  )}
                </div>
              ))}
            </section>

            <section className="rounded-2xl border border-[#272a33] bg-[#1a1c22] p-5">
              <h2 className="text-sm font-semibold text-gray-300">공제 유형별 breakdown</h2>
              {data.by_code.length === 0 && (
                <p className="mt-3 text-sm text-gray-500">집계된 공제대상 사용액이 없습니다.</p>
              )}
              <ul className="mt-3 space-y-3">
                {data.by_code.map((row) => {
                  const max = Math.max(1, Number(data.eligible_total));
                  const width = Math.min(100, (Number(row.amount) / max) * 100);
                  const tagMeta = TAX_DEDUCTION_TAGS.find((item) => item.code === row.code);
                  const isZeroTagged = Boolean(tagMeta) && Number(row.amount) <= 0;
                  return (
                    <li key={row.code}>
                      <div className="flex items-baseline justify-between text-sm">
                        <span className="font-medium text-gray-200">
                          {row.label}
                          <span className="ml-2 text-xs text-gray-500">
                            {(row.rate * 100).toFixed(0)}%
                          </span>
                        </span>
                        <span className="text-gray-300">{formatMoney(row.amount)}</span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-[#121316]">
                        <div className="h-full rounded-full bg-indigo-500" style={{ width: `${width}%` }} />
                      </div>
                      {isZeroTagged && tagMeta ? (
                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-[#343846] bg-[#14161c] px-2.5 py-1.5 text-xs text-gray-400">
                          <span>{tagMeta.zeroHint}</span>
                          <Link
                            href="/ledger"
                            className="shrink-0 font-semibold text-blue-400 hover:text-blue-300"
                          >
                            가계부에서 태그 달기 →
                          </Link>
                        </div>
                      ) : (
                        <div className="mt-0.5 text-right text-xs text-gray-500">
                          공제 {formatMoney(row.deduction)}
                        </div>
                      )}
                    </li>
                  );
                })}
                {/* 수동 태그가 필요한 전통시장·도서공연이 집계에 없으면 0원 안내 행으로 표시한다. */}
                {TAX_DEDUCTION_TAGS.filter(
                  (meta) => !data.by_code.some((row) => row.code === meta.code),
                ).map((meta) => {
                  const draftRate = TAX_CARD_2027_DRAFT.rates.find((r) => r.code === meta.code);
                  const label = draftRate?.label ?? meta.label;
                  const ratePercent = draftRate ? (draftRate.rate * 100).toFixed(0) : String(meta.ratePercent);
                  return (
                    <li key={meta.code}>
                      <div className="flex items-baseline justify-between text-sm">
                        <span className="font-medium text-gray-400">
                          {label}
                          <span className="ml-2 text-xs text-gray-500">{ratePercent}%</span>
                        </span>
                        <span className="text-gray-500">0원</span>
                      </div>
                      <div className="mt-1 h-2 overflow-hidden rounded-full bg-[#121316]" />
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-[#343846] bg-[#14161c] px-2.5 py-1.5 text-xs text-gray-400">
                        <span>{meta.zeroHint}</span>
                        <Link
                          href="/ledger"
                          className="shrink-0 font-semibold text-blue-400 hover:text-blue-300"
                        >
                          가계부에서 태그 달기 →
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div
                className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                  data.unmapped_count > 0
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                    : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                }`}
              >
                <span>
                  미분류 지출 <strong>{data.unmapped_count}건</strong> ({formatMoney(data.unmapped_total)})
                  {data.unmapped_count > 0
                    ? ' — 집계에서 제외됩니다. 현금·계좌이체 지출은 #현금영수증 태그를 켜면 집계됩니다 (목표 0건).'
                    : ' — 목표 0건 달성'}
                </span>
                {data.unmapped_count > 0 && (
                  <Link
                    href="/ledger"
                    className="shrink-0 font-semibold text-amber-300 underline-offset-2 hover:underline"
                  >
                    가계부에서 확인 →
                  </Link>
                )}
              </div>
            </section>

            <section className="rounded-2xl border border-[#272a33] bg-[#1a1c22] p-5">
              <h2 className="text-sm font-semibold text-gray-300">월별 공제대상 추이</h2>
              <div className="mt-4 flex h-32 items-end gap-1.5">
                {data.monthly.map((row) => (
                  <div key={row.month} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                    <div
                      className="w-full rounded-t bg-blue-600/80"
                      style={{ height: `${Math.max(2, (Number(row.eligible) / maxMonthly) * 100)}%` }}
                      title={`${row.month}월 ${formatMoney(row.eligible)}`}
                    />
                    <span className="text-[10px] text-gray-500">{row.month}</span>
                  </div>
                ))}
              </div>
            </section>

            <TaxSavingSimulatorSection key={`sim-${data.year}`} year={data.year} />

            <HometaxReconcileSection key={data.year} year={data.year} />
          </div>
        )
      )}
    </div>
  );
}
