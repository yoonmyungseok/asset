'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import type { ProductiveIsaIneligibleReason, TaxSavingSimulation } from '@/types/api';
import { formatMoney } from '@/lib/utils/format';

interface Props {
  year: number;
}

function toRatePercent(rate: number | null): string {
  if (rate == null) return '-';
  return `${(rate * 100).toFixed(1)}%`;
}

function describeProductiveIsaStatus(reason: ProductiveIsaIneligibleReason | null): string {
  switch (reason) {
    case 'NOT_YOUTH':
      return '청년 우대 체크 시 적용';
    case 'NO_SALARY':
      return '총급여 입력 필요';
    case 'OVER_SALARY_75M':
      return '총급여 7,500만원 초과 미적용';
    case 'NO_CONTRIBUTION':
      return '납입 예정액 없음';
    default:
      return '';
  }
}

export function TaxSavingSimulatorSection({ year }: Props) {
  const [savingsInput, setSavingsInput] = useState('');
  const [irpInput, setIrpInput] = useState('');
  const [isaConversionInput, setIsaConversionInput] = useState('');
  const [productiveIsaInput, setProductiveIsaInput] = useState('');
  const [isYouth, setIsYouth] = useState(false);
  const [data, setData] = useState<TaxSavingSimulation | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchSimulation = useCallback(
    async (options: {
      pensionSavings?: number;
      irp?: number;
      isaConversion?: number;
      productiveIsa?: number;
      youth: boolean;
    }) => {
      setLoading(true);
      try {
        const result = await api.getTaxSavingSimulation(year, {
          pension_savings_contribution: options.pensionSavings,
          irp_contribution: options.irp,
          isa_conversion_amount: options.isaConversion,
          productive_isa_contribution: options.productiveIsa,
          is_youth: options.youth,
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
        setSavingsInput(String(Math.round(Number(result.pension_savings_contributed_so_far))));
        setIrpInput(String(Math.round(Number(result.irp_contributed_so_far))));
        setProductiveIsaInput(
          String(Math.round(Number(result.productive_isa_contributed_so_far))),
        );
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

  const parseOptionalInt = (raw: string): number | undefined | 'invalid' => {
    const cleaned = raw.replace(/,/g, '').trim();
    if (cleaned === '') return undefined;
    const value = Number.parseInt(cleaned, 10);
    if (Number.isNaN(value) || value < 0) return 'invalid';
    return value;
  };

  const handleSimulate = async () => {
    const savingsValue = parseOptionalInt(savingsInput);
    const irpValue = parseOptionalInt(irpInput);
    const isaConversionValue = parseOptionalInt(isaConversionInput);
    const productiveIsaValue = parseOptionalInt(productiveIsaInput);
    if (
      savingsValue === 'invalid' ||
      irpValue === 'invalid' ||
      isaConversionValue === 'invalid' ||
      productiveIsaValue === 'invalid'
    ) {
      alert('금액은 0 이상의 숫자로 입력해 주세요.');
      return;
    }
    await fetchSimulation({
      pensionSavings: savingsValue,
      irp: irpValue,
      isaConversion: isaConversionValue,
      productiveIsa: productiveIsaValue,
      youth: isYouth,
    });
  };

  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-600">통합 절세 시뮬레이터 (M5-1)</h2>
        {data?.total_saving != null && (
          <span className="text-lg font-bold text-emerald-700">
            예상 환급 {formatMoney(data.total_saving)}
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-gray-500">
        카드 소득공제 + 연금저축·IRP 세액공제 + ISA 전환 + 생산적금융 ISA 청년 소득공제를 합산한 참고용 추정치입니다.
      </p>

      <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-xs text-gray-700">
        <input
          type="checkbox"
          checked={isYouth}
          onChange={(e) => setIsYouth(e.target.checked)}
          className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
        />
        <span>청년 세제 우대 적용 (만 15~34세, 군 복무 최대 6년 미산입 — IRP 16.5% · 생산적금융 ISA 10%)</span>
      </label>

      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
        <label className="text-sm text-gray-500">
          연금저축 예정액 (원)
          <input
            type="text"
            inputMode="numeric"
            value={savingsInput}
            onChange={(e) => setSavingsInput(e.target.value)}
            placeholder="최대 600만"
            className="mt-1 block w-full rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-2 text-base text-gray-900 outline-none focus:border-blue-500"
          />
        </label>
        <label className="text-sm text-gray-500">
          IRP·DC 추가납입 (원)
          <input
            type="text"
            inputMode="numeric"
            value={irpInput}
            onChange={(e) => setIrpInput(e.target.value)}
            placeholder="합산 900만"
            className="mt-1 block w-full rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-2 text-base text-gray-900 outline-none focus:border-blue-500"
          />
        </label>
        <label className="text-sm text-gray-500">
          ISA → 연금 전환 (원)
          <input
            type="text"
            inputMode="numeric"
            value={isaConversionInput}
            onChange={(e) => setIsaConversionInput(e.target.value)}
            placeholder="없으면 비워두기"
            className="mt-1 block w-full rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-2 text-base text-gray-900 outline-none focus:border-blue-500"
          />
        </label>
        <label className="text-sm text-gray-500">
          생산적금융 ISA 납입 (원)
          <input
            type="text"
            inputMode="numeric"
            value={productiveIsaInput}
            onChange={(e) => setProductiveIsaInput(e.target.value)}
            placeholder="연 2,000만 한도"
            className="mt-1 block w-full rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-2 text-base text-gray-900 outline-none focus:border-blue-500"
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

      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

      {data && (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-3">
            <div className="text-xs text-gray-500">카드 소득공제 절세</div>
            <div className="mt-1 text-base font-bold text-gray-900">
              {data.card.saving == null ? '총급여 입력 필요' : formatMoney(data.card.saving)}
            </div>
            <div className="mt-1 text-[11px] text-gray-500">
              공제 {formatMoney(data.card.expected_deduction)} × {toRatePercent(data.card.marginal_rate)}
            </div>
          </div>
          <div className="rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-3">
            <div className="text-xs text-gray-500">연금 세액공제 (ISA 전환 포함)</div>
            <div className="mt-1 text-base font-bold text-gray-900">{formatMoney(data.pension.credit)}</div>
            <div className="mt-1 text-[11px] text-gray-500">
              연금저축 {formatMoney(data.pension.savings.eligible)}({toRatePercent(data.pension.savings.credit_rate)}) ·
              IRP {formatMoney(data.pension.irp.eligible)}({toRatePercent(data.pension.irp.credit_rate)})
            </div>
          </div>
          <div className="rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-3">
            <div className="text-xs text-gray-500">생산적금융 ISA 청년 공제</div>
            <div className="mt-1 text-base font-bold text-gray-900">
              {data.productive_isa.saving == null
                ? '총급여 입력 필요'
                : formatMoney(data.productive_isa.saving)}
            </div>
            <div className="mt-1 text-[11px] text-gray-500">
              {data.productive_isa.eligible
                ? `공제 ${formatMoney(data.productive_isa.deduction)} × ${toRatePercent(data.productive_isa.marginal_rate)}`
                : describeProductiveIsaStatus(data.productive_isa.ineligible_reason)}
            </div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3">
            <div className="text-xs text-emerald-700">합계 예상 환급액</div>
            <div className="mt-1 text-base font-bold text-emerald-800">
              {data.total_saving == null ? '총급여 입력 필요' : formatMoney(data.total_saving)}
            </div>
            <div className="mt-1 text-[11px] text-emerald-700/70">참고용 추정치 · 투자자문 아님</div>
          </div>
        </div>
      )}

      {data && data.assumptions.length > 0 && (
        <details className="mt-3 text-xs text-gray-500">
          <summary className="cursor-pointer text-gray-500">계산 가정 보기</summary>
          <ul className="mt-1.5 list-disc space-y-1 pl-5">
            {data.assumptions.map((assumption) => (
              <li key={assumption}>{assumption}</li>
            ))}
            {data.card.marginal_rate_label && <li>카드·생산적금융 ISA 한계세율: {data.card.marginal_rate_label}</li>}
            <li>연금 세액공제율: {data.pension.credit_rate_label}</li>
            <li>IRP 공제율: {data.pension.irp.credit_rate_label}</li>
          </ul>
        </details>
      )}
    </section>
  );
}
