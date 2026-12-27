'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import CategorySpendingBreakdown from '@/components/ledger/CategorySpendingBreakdown';
import DeficitResponseCard from '@/components/ledger/DeficitResponseCard';
import MonthNavigator from '@/components/ledger/MonthNavigator';
import SurplusRecommendationCard from '@/components/ledger/SurplusRecommendationCard';
import { useLedgerMonth } from '@/hooks/useLedgerMonth';
import type { LedgerNarration, LedgerSummary } from '@/types/api';
import { CARD_TYPES, formatMoney } from '@/lib/utils/format';

export default function LedgerAnalysisPage() {
  const { year, month, monthQuery } = useLedgerMonth();
  const [summary, setSummary] = useState<LedgerSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [narration, setNarration] = useState<LedgerNarration | null>(null);
  const [narrating, setNarrating] = useState(false);
  const [narrationError, setNarrationError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const data = await api.getLedgerSummary(year, month);
      setSummary(data);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [year, month]);

  useEffect(() => {
    // effect 본문에서 동기 setState를 피하기 위해 마이크로태스크로 지연하고,
    // 의존성이 바뀌거나 언마운트되면 예약된 호출을 취소한다.
    let cancelled = false;
    void Promise.resolve().then(async () => {
      if (cancelled) return;
      setLoading(true);
      await loadData();
    });
    return () => {
      cancelled = true;
    };
  }, [loadData]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await api.refreshDashboard();
      await loadData();
    } finally {
      setRefreshing(false);
    }
  };

  const handleNarrate = async () => {
    setNarrating(true);
    setNarrationError(null);
    try {
      const result = await api.narrateLedgerMonth(year, month);
      setNarration(result);
    } catch (e) {
      setNarrationError(e instanceof Error ? e.message : '문장 변환에 실패했습니다.');
    } finally {
      setNarrating(false);
    }
  };

  if (loading && !summary) {
    return (
      <div className="flex min-h-[60vh] w-full items-center justify-center bg-[#121316] text-sm text-gray-400">
        <div className="flex items-center gap-2">
          <div className="h-4 w-4 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
          <span>분석 데이터를 불러오는 중...</span>
        </div>
      </div>
    );
  }

  if (!summary) return null;

  const sortedCards = [...summary.by_card].sort(
    (a, b) => Number(b.amount) - Number(a.amount),
  );
  const totalCardExpense = sortedCards.reduce((sum, c) => sum + Number(c.amount), 0);
  const totalExpenseAmount = Number(summary.total_expense);
  const reimbursementInAmount = Number(summary.reimbursement_in_total);
  const reimbursementOutAmount = Number(summary.reimbursement_out_total);
  const showNetExpense = reimbursementInAmount > 0;
  // 실소비 계산식: max(0, 결제 총액 - max(0, 반환입금 - 반환예정))
  const reimbursementOffset = Math.max(0, reimbursementInAmount - reimbursementOutAmount);
  const unappliedExcess = Math.max(0, reimbursementOffset - totalExpenseAmount);

  return (
    <div className="w-full min-h-screen bg-[#121316] p-4 pb-[calc(7.2rem+max(12px,env(safe-area-inset-bottom,0px)))] lg:p-6 lg:pb-6 font-sans text-gray-200 overflow-x-hidden">
      {/* 상단 헤더: 다른 페이지의 PageHeader(mb-6, text-xl lg:text-2xl)와 동일한 규격 */}
      <header className="mb-6 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-bold tracking-tight text-white lg:text-2xl">가계부 분석</h1>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="flex items-center gap-1 rounded-xl border border-[#272a33] bg-[#1a1c22] px-3.5 py-2 text-sm font-semibold text-gray-300 transition-colors hover:bg-[#252834] hover:text-white disabled:opacity-50"
          >
            <span>{refreshing ? '갱신 중...' : '새로고침 ↻'}</span>
          </button>
          <Link
            href={`/ledger${monthQuery}`}
            className="flex items-center gap-1 rounded-xl border border-[#272a33] bg-[#1a1c22] px-3.5 py-2 text-sm font-semibold text-gray-300 transition-colors hover:bg-[#252834] hover:text-white"
          >
            <span>←</span> 거래목록
          </Link>
          <Link
            href="/ledger/tax-card"
            className="flex items-center gap-1 rounded-xl border border-[#272a33] bg-[#1a1c22] px-3.5 py-2 text-sm font-semibold text-gray-300 transition-colors hover:bg-[#252834] hover:text-white"
          >
            연말정산 카드 트래커
          </Link>
          <Link
            href={`/ledger/budgets${monthQuery}`}
            className="flex items-center gap-1 rounded-xl border border-[#272a33] bg-[#1a1c22] px-3.5 py-2 text-sm font-semibold text-gray-300 transition-colors hover:bg-[#252834] hover:text-white"
          >
            예산 관리
          </Link>
          <button
            type="button"
            onClick={handleNarrate}
            disabled={narrating}
            className="flex items-center gap-1 rounded-xl border border-[#272a33] bg-[#1a1c22] px-3.5 py-2 text-sm font-semibold text-gray-300 transition-colors hover:bg-[#252834] hover:text-white disabled:opacity-50"
          >
            <span>{narrating ? '문장 변환 중...' : '문장으로 보기'}</span>
          </button>
        </div>
      </header>

      {/* 월 네비게이터 */}
      <div className="mb-4">
        <MonthNavigator />
      </div>

      {/* 로컬 LLM 서술 결과 (M3-6) */}
      {narrationError && (
        <p role="alert" className="mb-4 rounded-xl border border-red-900/50 bg-red-950/40 px-4 py-3 text-sm text-red-300">
          {narrationError}
        </p>
      )}
      {narration && (
        <section
          aria-label="이달의 가계부 한 문단 요약"
          className="mb-4 rounded-2xl border border-[#262932] bg-[#1c1e24] p-5 shadow-sm"
        >
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-white">이달의 가계부 요약</h2>
            <span className="rounded-md border border-[#333845] bg-[#232630] px-2 py-0.5 text-[11px] font-semibold text-gray-300">
              {narration.source === 'llm' ? '로컬 LLM 서술' : '규칙 기반 요약'}
            </span>
          </div>
          <p className="text-sm leading-relaxed text-gray-200">{narration.text}</p>
          <p className="mt-2 text-[11px] leading-relaxed text-gray-500">
            ※ 규칙 결과를 문장으로만 푼 것으로 투자자문·매매 권유가 아닙니다. 데이터는 이 기기의 로컬 모델(또는 내장 규칙)으로만 처리됩니다.
          </p>
        </section>
      )}

      {/* 카테고리별 지출 카드 */}
      <CategorySpendingBreakdown
        categories={summary.by_category}
        totalExpense={summary.total_expense}
      />

      {/* 정산 차감 후 실소비 보조 표시 (반환입금이 있을 때만 노출) */}
      {showNetExpense && (
        <section
          aria-label="정산 차감 후 실소비"
          className="mb-4 rounded-2xl border border-emerald-800/40 bg-[#1c1e24] p-5 shadow-sm"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-white">정산 차감 후 실소비</h2>
                <span className="rounded-md border border-emerald-800/50 bg-emerald-950/50 px-2 py-0.5 text-[11px] font-semibold text-[#00d282]">
                  보조 지표
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-gray-400">
                연말정산 카드 공제는 결제 총액 기준이며, 정산 입금은 실소비 분석에서만 차감됩니다.
              </p>
            </div>
            <div className="shrink-0 sm:text-right">
              <span className="mb-0.5 block text-xs text-gray-400">실소비</span>
              <span className="whitespace-nowrap text-xl font-bold tracking-tight tabular-nums text-[#00d282] sm:text-2xl">
                {formatMoney(summary.net_expense)}
              </span>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded-xl border border-[#262932]/70 bg-[#15171c] p-3">
              <span className="mb-1 block text-xs text-gray-400">결제 총액</span>
              <span className="whitespace-nowrap text-sm font-bold tabular-nums text-white">
                {formatMoney(summary.total_expense)}
              </span>
            </div>
            <div className="rounded-xl border border-[#262932]/70 bg-[#15171c] p-3">
              <span className="mb-1 block text-xs text-gray-400">
                반환입금{reimbursementOutAmount > 0 ? ' (반환예정 상계)' : ''}
              </span>
              <span className="whitespace-nowrap text-sm font-bold tabular-nums text-gray-200">
                {formatMoney(summary.reimbursement_in_total)}
              </span>
              {reimbursementOutAmount > 0 && (
                <span className="mt-0.5 block text-[11px] tabular-nums text-gray-400">
                  반환예정 {formatMoney(summary.reimbursement_out_total)} 상계
                </span>
              )}
            </div>
            <div className="rounded-xl border border-[#262932]/70 bg-[#15171c] p-3">
              <span className="mb-1 block text-xs text-gray-400">실소비 차감액</span>
              <span className="whitespace-nowrap text-sm font-bold tabular-nums text-[#00d282]">
                {reimbursementOffset > 0 ? `-${formatMoney(reimbursementOffset)}` : formatMoney(0)}
              </span>
              {unappliedExcess > 0 && (
                <span className="mt-0.5 block text-[11px] tabular-nums text-gray-400">
                  결제 총액 초과분 {formatMoney(unappliedExcess)} 하한 0원 적용
                </span>
              )}
            </div>
          </div>
        </section>
      )}

      {/* 잉여 자금 배분 추천 카드 (M3-3) */}
      {summary.surplus_allocation && (
        <SurplusRecommendationCard allocation={summary.surplus_allocation} year={year} />
      )}

      {/* 적자 대응 추천 카드 (M3-4 + M3-5) */}
      {summary.deficit_response && (
        <DeficitResponseCard response={summary.deficit_response} year={year} month={month} />
      )}

      {/* 전월 대비 지출 변화 카드 */}
      {summary.comparison && (
        <div className="mb-4 rounded-2xl border border-[#262932] bg-[#1c1e24] p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-white">전월 대비</h2>
            {summary.comparison.expense_change_rate && (
              <span
                className={`rounded-lg px-2.5 py-1 text-xs font-bold border ${
                  Number(summary.comparison.expense_change_rate) > 0
                    ? 'bg-red-950/40 text-red-400 border-red-800/40'
                    : 'bg-emerald-950/40 text-[#00d282] border-emerald-800/40'
                }`}
              >
                {Number(summary.comparison.expense_change_rate) > 0 ? '+' : ''}
                {summary.comparison.expense_change_rate}%
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-[#262932]/70 bg-[#15171c] p-3.5">
              <span className="mb-1 block text-xs text-gray-400">이번 달 지출</span>
              <span className="text-lg font-bold text-white">{formatMoney(summary.total_expense)}</span>
            </div>
            <div className="rounded-xl border border-[#262932]/70 bg-[#15171c] p-3.5">
              <span className="mb-1 block text-xs text-gray-400">전월 지출</span>
              <span className="text-lg font-bold text-gray-300">
                {formatMoney(summary.comparison.prev_month_expense)}
              </span>
            </div>
            <div className="rounded-xl border border-[#262932]/70 bg-[#15171c] p-3.5">
              <span className="mb-1 block text-xs text-gray-400">전월 대비 변화</span>
              <span
                className={`text-lg font-bold ${
                  Number(summary.comparison.expense_change_rate) > 0 ? 'text-red-400' : 'text-[#00d282]'
                }`}
              >
                {Number(summary.comparison.expense_change_rate) > 0 ? '+' : ''}
                {summary.comparison.expense_change_rate}%
              </span>
            </div>
          </div>
        </div>
      )}

      {/* 카드별 사용 카드 */}
      {sortedCards.length > 0 && (
        <div className="mb-4 rounded-2xl border border-[#262932] bg-[#1c1e24] p-5 shadow-sm">
          <div className="mb-4">
            <h2 className="text-base font-bold text-white">카드별 사용</h2>
            <p className="mt-1 text-xs sm:text-[13px] text-gray-400">
              이번 달 카드 결제 합계 <strong className="font-semibold text-white">{formatMoney(totalCardExpense)}</strong>
              {' '}(전체 지출의 {summary.total_expense !== '0'
                ? ((totalCardExpense / Number(summary.total_expense)) * 100).toFixed(1)
                : '0'}%)
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#262932] text-xs font-semibold text-gray-400">
                  <th className="pb-3 font-medium">카드</th>
                  <th className="pb-3 font-medium">유형</th>
                  <th className="pb-3 font-medium text-right">사용액</th>
                  <th className="pb-3 font-medium text-right">비중</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#262932]/50">
                {sortedCards.map((c) => (
                  <tr key={c.card_id} className="transition-colors hover:bg-[#20222a]">
                    <td className="py-3 font-medium text-gray-200">
                      {c.card_name}
                      {c.last_four ? <span className="font-normal text-gray-500"> · {c.last_four}</span> : null}
                    </td>
                    <td className="py-3 text-xs text-gray-400">{CARD_TYPES[c.card_type] ?? c.card_type}</td>
                    <td className="py-3 text-right font-bold text-white">{formatMoney(c.amount)}</td>
                    <td className="py-3 text-right text-xs font-medium text-gray-400">{c.ratio}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

