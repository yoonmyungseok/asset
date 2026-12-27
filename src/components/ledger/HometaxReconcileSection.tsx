'use client';

import { useRef, useState } from 'react';
import { api } from '@/lib/api/client';
import { formatMoney } from '@/lib/utils/format';
import type { TaxReconcileResult, TaxReconcileStatus } from '@/types/api';

interface HometaxReconcileSectionProps {
  year: number;
}

const SAMPLE_CSV_CONTENT = [
  '구분,사용구분,공제대상금액',
  '신용카드,일반,12000000',
  '직불카드,일반,4500000',
  '현금영수증,일반,500000',
  '신용카드,전통시장,300000',
  '신용카드,도서공연,200000',
  '합계,,17500000',
].join('\n');

function formatSignedMoney(raw: string): string {
  const num = Number(raw);
  if (!Number.isFinite(num) || num === 0) {
    return '0원';
  }
  const absFormatted = formatMoney(Math.abs(num));
  return num > 0 ? `+${absFormatted}` : `-${absFormatted}`;
}

function formatDiffPercent(diffRate: string | null): string {
  if (diffRate === null) {
    return '기준 0원';
  }
  const pct = Number(diffRate) * 100;
  if (!Number.isFinite(pct)) {
    return '-';
  }
  if (pct === 0) {
    return '0.00%';
  }
  return `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`;
}

function statusBadge(status: TaxReconcileStatus) {
  if (status === 'matched') {
    return {
      text: '일치',
      className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    };
  }
  if (status === 'within_tolerance') {
    return {
      text: '±1% 이내',
      className: 'border-blue-500/40 bg-blue-500/15 text-blue-300',
    };
  }
  return {
    text: '차이 확인',
    className: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  };
}

export function HometaxReconcileSection({ year }: HometaxReconcileSectionProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TaxReconcileResult | null>(null);

  const handleDownloadSample = () => {
    const blob = new Blob([`\uFEFF${SAMPLE_CSV_CONTENT}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `hometax-card-sample-${year}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleReconcile = async () => {
    if (!selectedFile) {
      setError('먼저 홈택스 간소화 자료(.xlsx, .csv, HTML .xls) 파일을 선택해 주세요.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const data = await api.reconcileTaxCard(year, selectedFile);
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : '홈택스 자료 대사에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReset = () => {
    setSelectedFile(null);
    setResult(null);
    setError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  return (
    <section className="rounded-2xl border border-[#272a33] bg-[#1a1c22] p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-gray-200">
            홈택스 간소화 자료 대사 ({year}년 귀속)
          </h2>
          <p className="mt-0.5 text-xs text-gray-400">
            홈택스 신용카드·직불카드·현금영수증 엑셀(.xlsx / .csv / HTML .xls)을 업로드해 유형별 앱 집계와 차이를 비교합니다.
          </p>
        </div>
        <button
          type="button"
          onClick={handleDownloadSample}
          className="rounded-lg border border-[#343846] bg-[#14161c] px-3 py-1.5 text-xs font-medium text-gray-300 transition-colors hover:bg-[#252834] hover:text-white"
        >
          샘플 CSV 내려받기
        </button>
      </div>

      <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.csv,.xls,.tsv"
          aria-label="홈택스 간소화 자료 파일"
          onChange={(e) => {
            const file = e.target.files?.[0] ?? null;
            setSelectedFile(file);
            setError(null);
          }}
          className="block w-full flex-1 cursor-pointer rounded-xl border border-[#272a33] bg-[#121316] px-3 py-2 text-xs text-gray-300 file:mr-3 file:rounded-lg file:border-0 file:bg-[#252834] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-gray-200 hover:file:bg-[#313545]"
        />
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleReconcile}
            disabled={submitting || !selectedFile}
            className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? '대사 중...' : '대사 실행'}
          </button>
          {(selectedFile || result) && (
            <button
              type="button"
              onClick={handleReset}
              className="rounded-xl border border-[#272a33] bg-[#121316] px-3 py-2 text-xs font-medium text-gray-400 transition-colors hover:text-white"
            >
              초기화
            </button>
          )}
        </div>
      </div>

      <p className="mt-2 text-[11px] text-gray-400">
        업로드 파일은 서버 메모리에만 임시 파싱되며 DB에 저장되지 않습니다. 실제 2027년 간소화 자료(2028년 1월 배포) 전에는 샘플 파일로 사전 검증할 수 있습니다.
      </p>

      {error && (
        <div className="mt-3 rounded-xl border border-red-900/70 bg-red-950/35 px-3.5 py-2.5 text-xs text-red-300">
          {error}
        </div>
      )}

      {result && (
        <div className="mt-4 space-y-4">
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 ${
              result.overall_within_tolerance
                ? 'border-emerald-500/35 bg-emerald-950/25 text-emerald-200'
                : 'border-amber-500/35 bg-amber-950/25 text-amber-200'
            }`}
          >
            <div className="text-xs">
              <div
                className={`font-semibold ${
                  result.overall_within_tolerance ? 'text-emerald-100' : 'text-amber-100'
                }`}
              >
                {result.overall_within_tolerance
                  ? `전체·유형별 차이가 ±${result.tolerance_percent}% 이내입니다.`
                  : `±${result.tolerance_percent}%를 초과하는 차이가 있습니다. 아래 원인 후보를 확인하세요.`}
              </div>
              <div
                className={`mt-0.5 text-[11px] ${
                  result.overall_within_tolerance ? 'text-emerald-200' : 'text-amber-200'
                }`}
              >
                파일: {result.file_name} ({result.file_format.toUpperCase()}) · 반영 {result.parsed_row_count}행 · 제외 {result.skipped_row_count}행
              </div>
            </div>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                result.overall_within_tolerance
                  ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-200'
                  : 'border-amber-400/40 bg-amber-500/20 text-amber-200'
              }`}
            >
              {result.overall_within_tolerance ? '대사 통과' : '확인 필요'}
            </span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-[#272a33]">
            <table className="w-full min-w-[540px] border-collapse text-left text-xs">
              <thead className="bg-[#14161c] text-gray-400">
                <tr>
                  <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap text-gray-300">공제 유형</th>
                  <th className="px-3.5 py-2.5 text-right font-semibold whitespace-nowrap text-gray-300">앱 집계</th>
                  <th className="px-3.5 py-2.5 text-right font-semibold whitespace-nowrap text-gray-300">홈택스 자료</th>
                  <th className="px-3.5 py-2.5 text-right font-semibold whitespace-nowrap text-gray-300">차이 (앱−홈택스)</th>
                  <th className="px-3.5 py-2.5 text-right font-semibold whitespace-nowrap text-gray-300">차이율</th>
                  <th className="px-3.5 py-2.5 text-center font-semibold whitespace-nowrap text-gray-300">판정</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232630] bg-[#121316]">
                {result.by_code.map((row) => {
                  const badge = statusBadge(row.status);
                  return (
                    <tr key={row.code} className="hover:bg-[#181a21]">
                      <td className="px-3.5 py-2.5 font-medium text-gray-200">{row.label}</td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap text-gray-200">
                        {formatMoney(row.app_amount)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap text-gray-300">
                        {formatMoney(row.hometax_amount)}
                      </td>
                      <td
                        className={`px-3.5 py-2.5 text-right font-medium whitespace-nowrap ${
                          Number(row.diff_amount) === 0
                            ? 'text-gray-400'
                            : row.within_tolerance
                              ? 'text-blue-300'
                              : 'text-amber-300'
                        }`}
                      >
                        {formatSignedMoney(row.diff_amount)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap text-gray-400">
                        {formatDiffPercent(row.diff_rate)}
                      </td>
                      <td className="px-3.5 py-2.5 text-center">
                        <span
                          className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}
                        >
                          {badge.text}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {(() => {
                  const totalBadge = statusBadge(result.total.status);
                  return (
                    <tr className="bg-[#171920] font-semibold">
                      <td className="px-3.5 py-2.5 text-white">합계</td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap text-white">
                        {formatMoney(result.total.app_total)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap text-gray-200">
                        {formatMoney(result.total.hometax_total)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap text-white">
                        {formatSignedMoney(result.total.diff_amount)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap text-gray-300">
                        {formatDiffPercent(result.total.diff_rate)}
                      </td>
                      <td className="px-3.5 py-2.5 text-center">
                        <span
                          className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${totalBadge.className}`}
                        >
                          {totalBadge.text}
                        </span>
                      </td>
                    </tr>
                  );
                })()}
              </tbody>
            </table>
          </div>

          {result.discrepancy_causes.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-gray-200">차이 원인 후보</h3>
              <ul className="space-y-2">
                {result.discrepancy_causes.map((cause, idx) => (
                  <li
                    key={`${cause.code}-${idx}`}
                    className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                      cause.severity === 'warning'
                        ? 'border-amber-500/30 bg-amber-950/20 text-amber-50'
                        : 'border-blue-500/30 bg-blue-950/20 text-blue-50'
                    }`}
                  >
                    <div
                      className={`font-semibold ${
                        cause.severity === 'warning' ? 'text-amber-100' : 'text-blue-100'
                      }`}
                    >
                      {cause.title}
                    </div>
                    <p
                      className={`mt-0.5 text-xs leading-relaxed ${
                        cause.severity === 'warning' ? 'text-amber-100' : 'text-blue-100'
                      }`}
                    >
                      {cause.detail}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {result.warnings.length > 0 && (
            <div className="rounded-xl border border-[#2d313d] bg-[#14161c] px-3.5 py-2.5 text-xs text-gray-400">
              <div className="font-semibold text-gray-200">파싱 참고·제외 행 ({result.warnings.length}건)</div>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11px] text-gray-300">
                {result.warnings.map((warning, idx) => (
                  <li key={idx} className="text-gray-300">{warning}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
