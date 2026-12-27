'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import type { TaxCardTracker } from '@/types/api';
import { formatMoney } from '@/lib/utils/format';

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
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async (targetYear: number) => {
    setLoading(true);
    try {
      const result = await api.getTaxCardTracker(targetYear);
      setData(result);
      setError(null);
      setSalaryInput(result.total_salary == null ? '' : String(result.total_salary));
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

  const handleSaveSalary = async () => {
    const totalSalary = Number.parseInt(salaryInput.replace(/,/g, ''), 10);
    if (Number.isNaN(totalSalary) || totalSalary < 0) {
      alert('총급여는 0 이상의 숫자로 입력해 주세요.');
      return;
    }
    setSaving(true);
    try {
      await api.updateTaxProfile({ year, total_salary: totalSalary });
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
                <button
                  type="button"
                  onClick={handleSaveSalary}
                  disabled={saving}
                  className="rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
                >
                  {saving ? '저장 중...' : '총급여 저장'}
                </button>
              </div>
              <p className="mt-2 text-xs text-gray-500">
                시작선 = 총급여 × 25%. 시작선 초과분부터 유형별 공제율이 적용됩니다 (가정치 기준).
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

            <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                { label: '공제대상 누적', value: formatMoney(data.eligible_total) },
                { label: '시작선 초과분', value: formatMoney(data.over_threshold) },
                {
                  label: '예상 공제액 (한도 적용)',
                  value: data.total_salary == null ? '-' : formatMoney(data.expected_deduction),
                },
                {
                  label: '기본 한도',
                  value: data.base_limit == null ? '-' : formatMoney(data.base_limit),
                },
              ].map((card) => (
                <div key={card.label} className="rounded-2xl border border-[#272a33] bg-[#1a1c22] p-4">
                  <div className="text-xs text-gray-500">{card.label}</div>
                  <div className="mt-1 truncate text-lg font-bold text-white">{card.value}</div>
                </div>
              ))}
            </section>

            <section className="rounded-2xl border border-[#272a33] bg-[#1a1c22] p-5">
              <h2 className="text-sm font-semibold text-gray-300">공제 유형별 breakdown</h2>
              {data.by_code.length === 0 ? (
                <p className="mt-3 text-sm text-gray-500">집계된 공제대상 사용액이 없습니다.</p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {data.by_code.map((row) => {
                    const max = Math.max(1, Number(data.eligible_total));
                    const width = Math.min(100, (Number(row.amount) / max) * 100);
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
                        <div className="mt-0.5 text-right text-xs text-gray-500">
                          공제 {formatMoney(row.deduction)}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              {Number(data.unmapped_total) > 0 && (
                <p className="mt-3 text-xs text-gray-500">
                  매핑되지 않은 지출 {formatMoney(data.unmapped_total)}은 집계에서 빠집니다.
                  태그·카테고리 매핑을 확인하세요.
                </p>
              )}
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
          </div>
        )
      )}
    </div>
  );
}
