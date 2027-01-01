'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api/client';
import CategorySpendingBreakdown from '@/components/ledger/CategorySpendingBreakdown';
import DeficitResponseCard from '@/components/ledger/DeficitResponseCard';
import MonthNavigator from '@/components/ledger/MonthNavigator';
import SurplusRecommendationCard from '@/components/ledger/SurplusRecommendationCard';
import { useLedgerMonth } from '@/hooks/useLedgerMonth';
import type { ExpenseBasis, LedgerNarration, LedgerSummary } from '@/types/api';
import { CARD_TYPES, formatMoney } from '@/lib/utils/format';

export default function LedgerAnalysisPage() {
  const { year, month, monthQuery } = useLedgerMonth();
  const [basis, setBasis] = useState<ExpenseBasis>('gross');
  const [summary, setSummary] = useState<LedgerSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [narration, setNarration] = useState<LedgerNarration | null>(null);
  const [narrating, setNarrating] = useState(false);
  const [narrationError, setNarrationError] = useState<string | null>(null);
  const autoNarratedRef = useRef<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const data = await api.getLedgerSummary(year, month, basis);
      setSummary(data);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [year, month, basis]);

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

  const handleNarrate = useCallback(async () => {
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
  }, [year, month]);

  // 페이지 진입·월 변경 시 AI 요약을 자동으로 1회 호출한다.
  // 수동 재시도(handleNarrate 직접 호출)는 이 가드와 무관하게 항상 실행된다.
  const narrationKey = `${year}-${month}`;
  useEffect(() => {
    if (autoNarratedRef.current === narrationKey) return;
    autoNarratedRef.current = narrationKey;
    setNarration(null);
    void handleNarrate();
  }, [narrationKey, handleNarrate]);

  if (loading && !summary) {
    return (
      <div className="flex min-h-[60vh] w-full items-center justify-center bg-gray-50 text-sm text-gray-500">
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
  const netExpenseAmount = Number(summary.net_expense);
  const reimbursementInAmount = Number(summary.reimbursement_in_total);
  const reimbursementOutAmount = Number(summary.reimbursement_out_total);
  const linkedReimbursementInAmount = Number(summary.linked_reimbursement_in_total ?? 0);
  const linkedOutRepaidAmount = Number(summary.linked_out_repaid_total ?? 0);
  const unlinkedReimbursementOffset = Number(summary.unlinked_reimbursement_offset ?? 0);
  const showNetExpense =
    linkedReimbursementInAmount > 0 ||
    linkedOutRepaidAmount > 0 ||
    reimbursementInAmount > 0;
  const totalAppliedOffset = Math.max(0, totalExpenseAmount - netExpenseAmount);
  const activeCategories =
    basis === 'net' && summary.by_category_net ? summary.by_category_net : summary.by_category;
  const activeCategoryTotal =
    basis === 'net' && summary.by_category_net
      ? String(summary.by_category_net.reduce((sum, item) => sum + Number(item.amount), 0))
      : summary.total_expense;

  return (
    <div className="w-full font-sans text-gray-900 overflow-x-hidden">
      {/* 상단 헤더: 다른 페이지의 PageHeader(mb-6, text-xl lg:text-2xl)와 동일한 규격 */}
      <header className="mb-6 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-bold tracking-tight text-gray-900 lg:text-2xl">가계부 분석</h1>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900 disabled:opacity-50"
          >
            <span>{refreshing ? '갱신 중...' : '새로고침 ↻'}</span>
          </button>
          <Link
            href={`/ledger${monthQuery}`}
            className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
          >
            <span>←</span> 거래목록
          </Link>
          <Link
            href="/ledger/tax-card"
            className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
          >
            연말정산 카드 트래커
          </Link>
          <Link
            href={`/ledger/budgets${monthQuery}`}
            className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
          >
            월 예산
          </Link>
          <button
            type="button"
            onClick={() => void handleNarrate()}
            disabled={narrating}
            className="flex items-center gap-1 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm font-semibold text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900 disabled:opacity-50"
          >
            <span>{narrating ? '문장 변환 중...' : narration ? '다시 생성' : '문장으로 보기'}</span>
          </button>
        </div>
      </header>

      {/* 월 네비게이터 */}
      <div className="mb-4">
        <MonthNavigator />
      </div>

      {/* 로컬 LLM 서술 결과 (M3-6) */}
      {narrating && !narration && !narrationError && (
        <section
          aria-label="AI 요약 불러오는 중"
          className="mb-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
        >
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-gray-900">이달의 가계부 요약</h2>
            <span className="rounded-md border border-gray-200 bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-600">
              생성 중...
            </span>
          </div>
          <div className="animate-pulse space-y-2" aria-hidden="true">
            <div className="h-3.5 w-full rounded bg-gray-200" />
            <div className="h-3.5 w-11/12 rounded bg-gray-200" />
            <div className="h-3.5 w-4/5 rounded bg-gray-200" />
          </div>
          <p className="mt-2 text-xs text-gray-500">AI 요약을 자동으로 생성하고 있습니다...</p>
        </section>
      )}
      {narrationError && (
        <div
          role="alert"
          className="mb-4 flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between"
        >
          <p>{narrationError}</p>
          <button
            type="button"
            onClick={() => void handleNarrate()}
            disabled={narrating}
            className="shrink-0 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-bold text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50"
          >
            {narrating ? '재시도 중...' : '다시 시도'}
          </button>
        </div>
      )}
      {narration && (
        <section
          aria-label="이달의 가계부 한 문단 요약"
          className="mb-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
        >
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-gray-900">이달의 가계부 요약</h2>
            <span className="rounded-md border border-gray-200 bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-600">
              {narration.source === 'gemini'
                ? `Gemini 서술${narration.model ? ` (${narration.model})` : ''}`
                : narration.source === 'llm'
                  ? '로컬 LLM 서술'
                  : '규칙 기반 요약'}
            </span>
          </div>
          <p className="text-sm leading-relaxed text-gray-700">{narration.text}</p>
          <p className="mt-2 text-[11px] leading-relaxed text-gray-500">
            {narration.source === 'gemini'
              ? '※ 비식별 집계 규칙 결과를 문장으로만 푼 것으로 투자자문·매매 권유가 아닙니다.'
              : '※ 규칙 결과를 문장으로만 푼 것으로 투자자문·매매 권유가 아닙니다. 데이터는 이 기기의 로컬 모델(또는 내장 규칙)으로만 처리됩니다.'}
          </p>
        </section>
      )}

      {/* 카테고리별 지출 카드 */}
      <CategorySpendingBreakdown
        categories={activeCategories}
        totalExpense={activeCategoryTotal}
        basis={basis}
        onBasisChange={setBasis}
        unallocatedOffset={summary.unallocated_reimbursement_offset}
      />

      {/* 정산 차감 후 실소비 보조 표시 (정산 내역이 있을 때 노출) */}
      {showNetExpense && (
        <section
          aria-label="정산 차감 후 실소비"
          className="mb-4 rounded-2xl border border-emerald-300 bg-white p-5 shadow-sm"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-gray-900">정산 차감 후 실소비</h2>
                <span className="rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-green-600">
                  보조 지표
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-gray-500">
                연말정산 카드 공제는 결제 총액 기준이며, 지출에 연결된 정산 입금은 원거래 귀속월 실소비에서 차감됩니다.
              </p>
            </div>
            <div className="shrink-0 sm:text-right">
              <span className="mb-0.5 block text-xs text-gray-500">실소비</span>
              <span className="whitespace-nowrap text-xl font-bold tracking-tight tabular-nums text-green-600 sm:text-2xl">
                {formatMoney(summary.net_expense)}
              </span>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
              <span className="mb-1 block text-xs text-gray-500">결제 총액</span>
              <span className="whitespace-nowrap text-sm font-bold tabular-nums text-gray-900">
                {formatMoney(summary.total_expense)}
              </span>
            </div>
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
              <span className="mb-1 block text-xs text-gray-500">지출 연결 정산</span>
              <span className="whitespace-nowrap text-sm font-bold tabular-nums text-cyan-700">
                {linkedReimbursementInAmount > 0 ? `-${formatMoney(linkedReimbursementInAmount)}` : formatMoney(0)}
              </span>
              {linkedOutRepaidAmount > 0 && (
                <span className="mt-0.5 block text-[11px] tabular-nums text-gray-500">
                  대납 회수 {formatMoney(linkedOutRepaidAmount)} (차감 제외)
                </span>
              )}
            </div>
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
              <span className="mb-1 block text-xs text-gray-500">미연결 정산 차감</span>
              <span className="whitespace-nowrap text-sm font-bold tabular-nums text-gray-700">
                {unlinkedReimbursementOffset > 0 ? `-${formatMoney(unlinkedReimbursementOffset)}` : formatMoney(0)}
              </span>
              {reimbursementOutAmount > 0 && (
                <span className="mt-0.5 block text-[11px] tabular-nums text-gray-500">
                  당월 반환예정 {formatMoney(reimbursementOutAmount)}
                </span>
              )}
            </div>
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
              <span className="mb-1 block text-xs text-gray-500">실소비 총 차감액</span>
              <span className="whitespace-nowrap text-sm font-bold tabular-nums text-green-600">
                {totalAppliedOffset > 0 ? `-${formatMoney(totalAppliedOffset)}` : formatMoney(0)}
              </span>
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
        <div className="mb-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-bold text-gray-900">전월 대비</h2>
            {summary.comparison.expense_change_rate && (
              <span
                className={`rounded-lg px-2.5 py-1 text-xs font-bold border ${
                  Number(summary.comparison.expense_change_rate) > 0
                    ? 'bg-red-50 text-red-600 border-red-300'
                    : 'bg-emerald-50 text-green-600 border-emerald-300'
                }`}
              >
                {Number(summary.comparison.expense_change_rate) > 0 ? '+' : ''}
                {summary.comparison.expense_change_rate}%
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5">
              <span className="mb-1 block text-xs text-gray-500">이번 달 지출</span>
              <span className="text-lg font-bold text-gray-900">{formatMoney(summary.total_expense)}</span>
            </div>
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5">
              <span className="mb-1 block text-xs text-gray-500">전월 지출</span>
              <span className="text-lg font-bold text-gray-600">
                {formatMoney(summary.comparison.prev_month_expense)}
              </span>
            </div>
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5">
              <span className="mb-1 block text-xs text-gray-500">전월 대비 변화</span>
              <span
                className={`text-lg font-bold ${
                  Number(summary.comparison.expense_change_rate) > 0 ? 'text-red-600' : 'text-green-600'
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
        <div className="mb-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="mb-4">
            <h2 className="text-base font-bold text-gray-900">카드별 사용</h2>
            <p className="mt-1 text-xs sm:text-[13px] text-gray-500">
              이번 달 카드 결제 합계 <strong className="font-semibold text-gray-900">{formatMoney(totalCardExpense)}</strong>
              {' '}(전체 지출의 {summary.total_expense !== '0'
                ? ((totalCardExpense / Number(summary.total_expense)) * 100).toFixed(1)
                : '0'}%)
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-xs font-semibold text-gray-500">
                  <th className="pb-3 font-medium">카드</th>
                  <th className="pb-3 font-medium">유형</th>
                  <th className="pb-3 font-medium text-right">사용액</th>
                  <th className="pb-3 font-medium text-right">비중</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {sortedCards.map((c) => (
                  <tr key={c.card_id} className="transition-colors hover:bg-gray-50">
                    <td className="py-3 font-medium text-gray-700">
                      {c.card_name}
                      {c.last_four ? <span className="font-normal text-gray-500"> · {c.last_four}</span> : null}
                    </td>
                    <td className="py-3 text-xs text-gray-500">{CARD_TYPES[c.card_type] ?? c.card_type}</td>
                    <td className="py-3 text-right font-bold text-gray-900">{formatMoney(c.amount)}</td>
                    <td className="py-3 text-right text-xs font-medium text-gray-500">{c.ratio}%</td>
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

