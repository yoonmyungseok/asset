'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import type { TaxSavingSimulation } from '@/types/api';
import { formatMoney } from '@/lib/utils/format';

interface Props {
  year: number;
}

function toRatePercent(rate: number | null): string {
  if (rate == null) return '-';
  return `${(rate * 100).toFixed(1)}%`;
}

export function TaxSavingSimulatorSection({ year }: Props) {
  const [pensionInput, setPensionInput] = useState('');
  const [isaInput, setIsaInput] = useState('');
  const [data, setData] = useState<TaxSavingSimulation | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchSimulation = useCallback(
    async (pension?: number, isa?: number) => {
      setLoading(true);
      try {
        const result = await api.getTaxSavingSimulation(year, {
          pension_contribution: pension,
          isa_conversion_amount: isa,
        });
        setData(result);
        setError(null);
      } catch (err) {
        setData(null);
        setError(err instanceof Error ? err.message : '시뮬레이션 조회에 실패했습니다.');
      } finally {
        setLoading(false);
      }
    },
    [year],
  );

  // 연도별 마운트(부모가 key로 리마운트) 시 기본값 1회 조회 — 입력값은 결과 콜백에서만 세팅한다.
  useEffect(() => {
    let active = true;
    api
      .getTaxSavingSimulation(year)
      .then((result) => {
        if (!active) return;
        setData(result);
        setPensionInput(String(Math.round(Number(result.pension_contributed_so_far))));
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : '시뮬레이션 조회에 실패했습니다.');
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSimulate = async () => {
    const pension = pensionInput.replace(/,/g, '').trim();
    const isa = isaInput.replace(/,/g, '').trim();
    const pensionValue = pension === '' ? undefined : Number.parseInt(pension, 10);
    const isaValue = isa === '' ? undefined : Number.parseInt(isa, 10);
    if (
      (pensionValue !== undefined && (Number.isNaN(pensionValue) || pensionValue < 0)) ||
      (isaValue !== undefined && (Number.isNaN(isaValue) || isaValue < 0))
    ) {
      alert('금액은 0 이상의 숫자로 입력해 주세요.');
      return;
    }
    await fetchSimulation(pensionValue, isaValue);
  };

  return (
    <section className="rounded-2xl border border-[#272a33] bg-[#1a1c22] p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-300">통합 절세 시뮬레이터 (M5-1)</h2>
        {data?.total_saving != null && (
          <span className="text-lg font-bold text-emerald-300">
            예상 환급 {formatMoney(data.total_saving)}
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-gray-500">
        카드 소득공제 + 연금 세액공제 + ISA 전환 추가분을 합산한 참고용 추정치입니다. 실제 세액과 다를 수 있습니다.
      </p>

      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex-1 text-sm text-gray-400">
          연금저축·IRP 연간 납입 예정 총액 (원)
          <input
            type="text"
            inputMode="numeric"
            value={pensionInput}
            onChange={(e) => setPensionInput(e.target.value)}
            placeholder="예: 9000000"
            className="mt-1 block w-full rounded-xl border border-[#272a33] bg-[#121316] px-3.5 py-2 text-base text-white outline-none focus:border-blue-500"
          />
        </label>
        <label className="flex-1 text-sm text-gray-400">
          ISA 만기 → 연금 전환 예정액 (원)
          <input
            type="text"
            inputMode="numeric"
            value={isaInput}
            onChange={(e) => setIsaInput(e.target.value)}
            placeholder="없으면 비워두기"
            className="mt-1 block w-full rounded-xl border border-[#272a33] bg-[#121316] px-3.5 py-2 text-base text-white outline-none focus:border-blue-500"
          />
        </label>
        <button
          type="button"
          onClick={handleSimulate}
          disabled={loading}
          className="rounded-xl bg-blue-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
        >
          {loading ? '계산 중...' : '시뮬레이션'}
        </button>
      </div>

      {error && <p className="mt-3 text-sm text-red-400">{error}</p>}

      {data && (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-[#272a33]/80 bg-[#121316]/60 px-3.5 py-3">
            <div className="text-xs text-gray-400">카드 소득공제 절세</div>
            <div className="mt-1 text-base font-bold text-white">
              {data.card.saving == null ? '총급여 입력 필요' : formatMoney(data.card.saving)}
            </div>
            <div className="mt-1 text-[11px] text-gray-500">
              공제 {formatMoney(data.card.expected_deduction)} × {toRatePercent(data.card.marginal_rate)}
            </div>
          </div>
          <div className="rounded-xl border border-[#272a33]/80 bg-[#121316]/60 px-3.5 py-3">
            <div className="text-xs text-gray-400">연금 세액공제 (ISA 전환 포함)</div>
            <div className="mt-1 text-base font-bold text-white">{formatMoney(data.pension.credit)}</div>
            <div className="mt-1 text-[11px] text-gray-500">
              인정 {formatMoney(data.pension.eligible)} (한도 {formatMoney(data.pension.total_limit)} · ISA 추가{' '}
              {formatMoney(data.pension.isa_bonus_limit)}) × {toRatePercent(data.pension.credit_rate)}
            </div>
          </div>
          <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/25 px-3.5 py-3">
            <div className="text-xs text-emerald-200">합계 예상 환급액</div>
            <div className="mt-1 text-base font-bold text-emerald-100">
              {data.total_saving == null ? '총급여 입력 필요' : formatMoney(data.total_saving)}
            </div>
            <div className="mt-1 text-[11px] text-emerald-200/70">참고용 추정치 · 투자자문 아님</div>
          </div>
        </div>
      )}

      {data && data.assumptions.length > 0 && (
        <details className="mt-3 text-xs text-gray-500">
          <summary className="cursor-pointer text-gray-400">계산 가정 보기</summary>
          <ul className="mt-1.5 list-disc space-y-1 pl-5">
            {data.assumptions.map((assumption) => (
              <li key={assumption}>{assumption}</li>
            ))}
            {data.card.marginal_rate_label && <li>카드 한계세율: {data.card.marginal_rate_label}</li>}
            <li>연금 세액공제율: {data.pension.credit_rate_label}</li>
          </ul>
        </details>
      )}
    </section>
  );
}
