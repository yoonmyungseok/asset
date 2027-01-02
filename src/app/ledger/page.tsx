'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api/client';
import LedgerCalendar from '@/components/ledger/LedgerCalendar';
import TransactionFormModal from '@/components/ledger/TransactionFormModal';
import { useLedgerMonth } from '@/hooks/useLedgerMonth';
import type { LedgerSummary, LedgerTransaction } from '@/types/api';
import { formatMoney, monthDateRange, todayISO } from '@/lib/utils/format';
import { aggregateDailyTotals } from '@/lib/utils/ledger';
import {
  CASH_RECEIPT_TAG,
  CASH_RECEIPT_UNISSUED_TAG,
  TAX_DEDUCTION_TAGS,
  applyQuickTaxDeductionTag,
  isCashReceiptEligiblePayment,
  type TaxDeductionTagName,
} from '@/lib/utils/tax-deduction-tags';

function renderTransactionTagBadges(tags: string[]) {
  if (!tags || tags.length === 0) return null;
  return tags.map((tag) => {
    const badgeClass =
      tag === '전통시장'
        ? 'border-amber-300 bg-amber-50 text-amber-700'
        : tag === '도서공연'
          ? 'border-violet-300 bg-violet-50 text-violet-700'
          : tag === '현금영수증'
            ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
            : tag === CASH_RECEIPT_UNISSUED_TAG
              ? 'border-slate-300 bg-slate-100 text-slate-600'
              : 'border-gray-200 bg-gray-100 text-gray-600';
    return (
      <span
        key={tag}
        className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${badgeClass}`}
      >
        #{tag}
      </span>
    );
  });
}

function renderSettlementMeta(tx: LedgerTransaction) {
  const settledAmount = Number(tx.settled_amount ?? 0);
  const netAmount = Number(tx.net_amount ?? tx.amount);

  if ((tx.type === 'expense' || tx.type === 'reimbursement_out') && settledAmount > 0) {
    if (tx.type === 'reimbursement_out' && netAmount === 0) {
      return (
        <span className="shrink-0 rounded-md border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-emerald-700">
          회수 완료
        </span>
      );
    }
    return (
      <span className="shrink-0 rounded-md border border-cyan-300 bg-cyan-50 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-cyan-700">
        정산 {formatMoney(settledAmount)} · 실부담 {formatMoney(netAmount)}
      </span>
    );
  }

  if (tx.type === 'reimbursement_in' && tx.linked_transaction_summary) {
    const parent = tx.linked_transaction_summary;
    const parentDate = parent.transaction_date.slice(5).replace('-', '/');
    const parentLabel = parent.merchant || parent.category.name;
    return (
      <span className="shrink-0 rounded-md border border-cyan-200 bg-cyan-50/70 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-cyan-700">
        연결: {parentDate} {parentLabel} {formatMoney(parent.amount)}
      </span>
    );
  }

  return null;
}

function canReceiveSettlement(tx: LedgerTransaction): boolean {
  if (tx.type !== 'expense' && tx.type !== 'reimbursement_out') return false;
  if (tx.type === 'expense' && tx.exclude_from_stats) return false;
  const remaining = Number(tx.net_amount ?? tx.amount);
  return remaining > 0;
}

type LedgerView = 'list' | 'calendar';
type FilterType = 'all' | 'expense' | 'income' | 'transfer' | 'card_bill_payment' | 'tax_unmapped';

function getTransactionVisual(tx: LedgerTransaction): { icon: string; bg: string } {
  const text = `${tx.category.name} ${tx.category.parent_name || ''} ${tx.merchant || ''} ${tx.memo || ''}`.toLowerCase();

  if (tx.type === 'transfer') {
    return { icon: '↔️', bg: 'bg-gray-100' };
  }
  if (
    text.includes('이자') ||
    text.includes('세이프박스') ||
    text.includes('예금') ||
    text.includes('적금') ||
    text.includes('배당') ||
    text.includes('금융') ||
    text.includes('은행')
  ) {
    return { icon: '🏦', bg: 'bg-blue-100' };
  }
  if (
    text.includes('용돈') ||
    text.includes('미션') ||
    text.includes('리워드') ||
    text.includes('앱테크') ||
    text.includes('포인트') ||
    text.includes('캐시') ||
    text.includes('케이뱅크') ||
    text.includes('토스')
  ) {
    return { icon: '📱', bg: 'bg-emerald-100' };
  }
  if (
    text.includes('식비') ||
    text.includes('식사') ||
    text.includes('밥') ||
    text.includes('점심') ||
    text.includes('저녁') ||
    text.includes('외식') ||
    text.includes('배달') ||
    text.includes('버거') ||
    text.includes('치킨') ||
    text.includes('피자') ||
    text.includes('식당')
  ) {
    return { icon: '🍔', bg: 'bg-orange-100' };
  }
  if (
    text.includes('카페') ||
    text.includes('커피') ||
    text.includes('스타벅스') ||
    text.includes('투썸') ||
    text.includes('디저트') ||
    text.includes('음료')
  ) {
    return { icon: '☕', bg: 'bg-amber-100' };
  }
  if (
    text.includes('교통') ||
    text.includes('지하철') ||
    text.includes('버스') ||
    text.includes('택시') ||
    text.includes('주유') ||
    text.includes('기차') ||
    text.includes('ktx')
  ) {
    return { icon: '🚌', bg: 'bg-sky-100' };
  }
  if (
    text.includes('쇼핑') ||
    text.includes('마트') ||
    text.includes('쿠팡') ||
    text.includes('편의점') ||
    text.includes('의류') ||
    text.includes('백화점') ||
    text.includes('컬리') ||
    text.includes('올리브영')
  ) {
    return { icon: '🛍️', bg: 'bg-pink-100' };
  }
  if (
    text.includes('급여') ||
    text.includes('월급') ||
    text.includes('상여') ||
    text.includes('수당') ||
    text.includes('알바')
  ) {
    return { icon: '💰', bg: 'bg-green-100' };
  }
  if (
    text.includes('주거') ||
    text.includes('월세') ||
    text.includes('관리비') ||
    text.includes('공과금') ||
    text.includes('가스') ||
    text.includes('전기') ||
    text.includes('수도') ||
    text.includes('통신')
  ) {
    return { icon: '🏠', bg: 'bg-slate-200' };
  }
  if (
    text.includes('의료') ||
    text.includes('병원') ||
    text.includes('약국') ||
    text.includes('치과') ||
    text.includes('건강')
  ) {
    return { icon: '💊', bg: 'bg-red-100' };
  }
  if (
    text.includes('여가') ||
    text.includes('문화') ||
    text.includes('영화') ||
    text.includes('넷플릭스') ||
    text.includes('운동') ||
    text.includes('취미') ||
    text.includes('여행')
  ) {
    return { icon: '🎬', bg: 'bg-violet-100' };
  }
  if (
    text.includes('교육') ||
    text.includes('책') ||
    text.includes('도서') ||
    text.includes('서점') ||
    text.includes('강의') ||
    text.includes('학원')
  ) {
    return { icon: '📚', bg: 'bg-cyan-100' };
  }
  if (tx.type === 'income' || tx.type === 'reimbursement_in') {
    return { icon: '🪙', bg: 'bg-green-100' };
  }
  return { icon: '💳', bg: 'bg-gray-100' };
}

function formatGroupDateHeader(dateStr: string, includeMonth = false): string {
  const today = todayISO();
  const [y, m, d] = dateStr.split('-').map(Number);
  const dayPrefix = includeMonth ? `${m}월 ${d}일` : `${d}일`;

  if (dateStr === today) {
    return `${dayPrefix} 오늘`;
  }

  const todayDate = new Date();
  const yesterday = new Date(todayDate);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayISO = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;

  if (dateStr === yesterdayISO) {
    return `${dayPrefix} 어제`;
  }

  const dateObj = new Date(y, m - 1, d);
  const weekdays = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
  return `${dayPrefix} ${weekdays[dateObj.getDay()]}`;
}

function getComparisonDiffText(currentExpense: number, prevExpense: number | null): string {
  if (prevExpense === null || prevExpense === 0) {
    return '이번 달 알뜰한 소비를 시작해보세요';
  }
  const diff = currentExpense - prevExpense;
  const abs = Math.abs(diff);
  let formatted = '';
  if (abs >= 100000000) {
    formatted = `${(abs / 100000000).toFixed(1)}억원`;
  } else if (abs >= 10000) {
    const man = Math.round(abs / 10000);
    formatted = `${man.toLocaleString()}만원`;
  } else {
    formatted = `${abs.toLocaleString()}원`;
  }

  if (diff > 0) {
    return `지난달 이때보다 ${formatted} 더 쓰는 중`;
  } else if (diff < 0) {
    return `지난달 이때보다 ${formatted} 덜 쓰는 중`;
  } else {
    return '지난달 이때와 지출 금액이 같아요';
  }
}

function getDefaultSelectedDate(year: number, month: number): string | null {
  const today = todayISO();
  const [todayYear, todayMonth] = today.split('-').slice(0, 2).map(Number);
  return todayYear === year && todayMonth === month ? today : null;
}

export default function LedgerPage() {
  const { year, month, monthQuery, goPrev, goNext } = useLedgerMonth();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const isTaxUnmappedMode = searchParams.get('taxStatus') === 'unmapped';

  const [transactions, setTransactions] = useState<LedgerTransaction[]>([]);
  const [summary, setSummary] = useState({ income: '0', expense: '0', net: '0' });
  const [comparisonSummary, setComparisonSummary] = useState<LedgerSummary | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<LedgerTransaction | null>(null);
  const [settlementTarget, setSettlementTarget] = useState<LedgerTransaction | null>(null);
  const [formDate, setFormDate] = useState<string | undefined>(undefined);
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [filterType, setFilterType] = useState<FilterType>(() =>
    isTaxUnmappedMode ? 'tax_unmapped' : 'all',
  );
  const [view, setView] = useState<LedgerView>('list');
  const [selectedDate, setSelectedDate] = useState<string | null>(() =>
    getDefaultSelectedDate(year, month),
  );
  const [loading, setLoading] = useState(true);
  const [updatingTxId, setUpdatingTxId] = useState<number | null>(null);
  const [quickActionNotice, setQuickActionNotice] = useState<string | null>(null);

  const setTaxUnmappedUrl = useCallback(
    (enabled: boolean, targetYear?: number) => {
      const params = new URLSearchParams(searchParams.toString());
      if (enabled) {
        params.set('taxStatus', 'unmapped');
        params.set('year', String(targetYear ?? year));
        setView('list');
      } else {
        params.delete('taxStatus');
      }
      const nextQuery = params.toString();
      router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname);
    },
    [pathname, router, searchParams, year],
  );

  const activeFilterType: FilterType = isTaxUnmappedMode ? 'tax_unmapped' : filterType;

  const handleFilterChange = (next: FilterType) => {
    setQuickActionNotice(null);
    if (next === 'tax_unmapped') {
      setFilterType('tax_unmapped');
      setTaxUnmappedUrl(true);
      return;
    }
    setFilterType(next);
    if (isTaxUnmappedMode) {
      setTaxUnmappedUrl(false);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (isTaxUnmappedMode) {
        const params: Record<string, string | number> = {
          tax_status: 'unmapped',
          tax_year: year,
          page_size: 200,
        };
        if (search) params.q = search;
        const txRes = await api.getLedgerTransactions(params);
        setTransactions(txRes.items);
        setComparisonSummary(null);
        const expense = txRes.items.reduce((s, t) => s + Number(t.amount), 0);
        setSummary({ income: '0', expense: String(expense), net: String(-expense) });
        return;
      }

      const { from_date, to_date } = monthDateRange(year, month);
      const params: Record<string, string | number> = { from_date, to_date, page_size: 500 };
      if (search) params.q = search;

      const [txRes, summaryRes] = await Promise.all([
        api.getLedgerTransactions(params),
        api.getLedgerSummary(year, month).catch(() => null),
      ]);

      setTransactions(txRes.items);
      setComparisonSummary(summaryRes);

      // 반환예정 이체·반환입금은 계좌 잔액을 움직이지만 지출·수입이 아니라 상단 합계에서 제외한다.
      const income = txRes.items
        .filter((t) => t.type === 'income')
        .reduce((s, t) => s + Number(t.amount), 0);
      const expense = txRes.items
        .filter((t) => t.type === 'expense')
        .reduce((s, t) => s + Number(t.amount), 0);
      setSummary({ income: String(income), expense: String(expense), net: String(income - expense) });
    } finally {
      setLoading(false);
    }
  }, [isTaxUnmappedMode, year, month, search]);

  useEffect(() => {
    // effect 본문에서 동기 setState를 피하기 위해 마이크로태스크로 지연하고,
    // 의존성이 바뀌거나 언마운트되면 예약된 호출을 취소한다.
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void load();
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  // 월이 바뀌면 선택 날짜를 렌더 단계에서 조정한다(초기 마운트는 useState 초기화로 일치).
  const monthKey = `${year}-${month}`;
  const [renderedMonthKey, setRenderedMonthKey] = useState(monthKey);
  if (renderedMonthKey !== monthKey) {
    setRenderedMonthKey(monthKey);
    setSelectedDate(getDefaultSelectedDate(year, month));
  }

  const filteredTransactions = useMemo(() => {
    if (isTaxUnmappedMode || activeFilterType === 'all' || activeFilterType === 'tax_unmapped') {
      return transactions;
    }
    if (activeFilterType === 'expense') {
      return transactions.filter((t) => t.type === 'expense');
    }
    if (activeFilterType === 'income') {
      return transactions.filter((t) => t.type === 'income');
    }
    if (activeFilterType === 'transfer' || activeFilterType === 'card_bill_payment') {
      return transactions.filter((t) => t.type === activeFilterType);
    }
    return transactions;
  }, [transactions, activeFilterType, isTaxUnmappedMode]);

  const dailyTotals = useMemo(() => aggregateDailyTotals(filteredTransactions), [filteredTransactions]);
  const sortedDates = useMemo(
    () => Object.keys(dailyTotals).sort((a, b) => b.localeCompare(a)),
    [dailyTotals],
  );

  const prevMonthExpense = comparisonSummary?.comparison?.prev_month_expense
    ? Number(comparisonSummary.comparison.prev_month_expense)
    : null;
  const currentExpenseNum = Number(summary.expense);
  const comparisonText = getComparisonDiffText(currentExpenseNum, prevMonthExpense);

  const handleDelete = async (id: number) => {
    await api.deleteLedgerTransaction(id);
    load();
  };

  const handleQuickTaxTag = async (tx: LedgerTransaction, targetTag: TaxDeductionTagName) => {
    if (updatingTxId !== null) return;
    setUpdatingTxId(tx.id);
    try {
      const nextTags = applyQuickTaxDeductionTag(
        tx.tags,
        targetTag,
        tx.payment_method?.name,
      );
      await api.updateLedgerTransaction(tx.id, { tag_names: nextTags });
      const label = tx.merchant || tx.memo || tx.category.name;
      const tagLabel = targetTag === CASH_RECEIPT_UNISSUED_TAG ? '미발급 확정(공제 제외)' : `#${targetTag}`;
      setQuickActionNotice(`“${label}” 거래를 ${tagLabel} 처리했습니다.`);
      setTransactions((prev) => {
        const remaining = prev.filter((item) => item.id !== tx.id);
        const remainingExpense = remaining.reduce((s, item) => s + Number(item.amount), 0);
        setSummary({ income: '0', expense: String(remainingExpense), net: String(-remainingExpense) });
        return remaining;
      });
    } catch (err) {
      alert(err instanceof Error ? err.message : '공제 태그 처리에 실패했습니다.');
    } finally {
      setUpdatingTxId(null);
    }
  };

  const openCreateForm = (targetDate?: string) => {
    setEditingTransaction(null);
    setSettlementTarget(null);
    setFormDate(targetDate);
    setShowForm(true);
  };

  const openEditForm = (tx: LedgerTransaction) => {
    setEditingTransaction(tx);
    setSettlementTarget(null);
    setFormDate(undefined);
    setShowForm(true);
  };

  const openSettlementForm = (tx: LedgerTransaction) => {
    setEditingTransaction(null);
    setSettlementTarget(tx);
    setFormDate(todayISO());
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingTransaction(null);
    setSettlementTarget(null);
    setFormDate(undefined);
  };

  return (
    <div className="w-full font-sans text-gray-900 select-none overflow-x-hidden">
      <div className="mx-auto w-full max-w-md lg:max-w-none">
        {/* 상단 헤더: 타이틀 & 우측 아이콘 버튼들 */}
        <header className="mb-4 flex items-center justify-between pt-1">
          <h1 className="text-xl font-bold tracking-tight text-gray-900">가계부</h1>
          <div className="flex items-center gap-3.5 text-gray-500">
            {/* 분석 바로가기 아이콘 (막대 차트) */}
            <Link
              href={`/ledger/analysis${monthQuery}`}
              className="transition-colors hover:text-gray-900"
              title="가계부 분석"
              aria-label="가계부 분석"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="20" x2="18" y2="10" />
                <line x1="12" y1="20" x2="12" y2="4" />
                <line x1="6" y1="20" x2="6" y2="14" />
              </svg>
            </Link>
            {/* 설정 바로가기 아이콘 */}
            <Link
              href="/settings"
              className="transition-colors hover:text-gray-900"
              title="설정"
              aria-label="설정"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </Link>
          </div>
        </header>

        {/* 월 네비게이션 & 지출/수입 요약 (미분류 모드에서는 연도 전체 기준 표시) */}
        {isTaxUnmappedMode ? (
          <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTaxUnmappedUrl(true, year - 1)}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-amber-200 bg-white text-sm text-amber-800 hover:bg-amber-100"
                  aria-label="이전 연도"
                >
                  ‹
                </button>
                <span className="px-1 text-base font-bold text-amber-900">
                  {year}년 연말정산 미분류 지출
                </span>
                <button
                  type="button"
                  onClick={() => setTaxUnmappedUrl(true, year + 1)}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-amber-200 bg-white text-sm text-amber-800 hover:bg-amber-100"
                  aria-label="다음 연도"
                >
                  ›
                </button>
              </div>
              <div className="flex items-center gap-2">
                <Link
                  href="/ledger/tax-card"
                  className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                >
                  트래커로 돌아가기
                </Link>
                <button
                  type="button"
                  onClick={() => handleFilterChange('all')}
                  className="rounded-lg bg-amber-800 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700"
                >
                  필터 해제
                </button>
              </div>
            </div>
            <p className="mt-2 text-xs text-amber-900/90">
              미분류 <strong>{transactions.length}건</strong> ({formatMoney(summary.expense)}) — 각 거래 아래 버튼으로
              공제 태그 또는 <strong>미발급 확정</strong>을 원클릭 처리할 수 있습니다.
            </p>
            {quickActionNotice && (
              <div className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800">
                {quickActionNotice}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={goPrev}
                  className="flex h-8 w-8 items-center justify-center rounded-xl border border-gray-200 bg-white text-base text-gray-600 transition-colors hover:bg-gray-50 hover:text-gray-900"
                  aria-label="이전 달"
                >
                  ‹
                </button>
                <span className="px-1 text-xl font-bold tracking-tight text-gray-900 whitespace-nowrap">{month}월</span>
                <button
                  type="button"
                  onClick={goNext}
                  className="flex h-8 w-8 items-center justify-center rounded-xl border border-gray-200 bg-white text-base text-gray-600 transition-colors hover:bg-gray-50 hover:text-gray-900"
                  aria-label="다음 달"
                >
                  ›
                </button>
              </div>

              <div className="flex flex-col gap-1 shrink-0 text-right">
                <div className="flex items-baseline justify-between gap-3.5">
                  <span className="text-[13px] font-medium text-gray-500 whitespace-nowrap">지출</span>
                  <span className="text-[19px] font-bold leading-tight tracking-tight text-gray-900 whitespace-nowrap">
                    {formatMoney(summary.expense)}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-3.5">
                  <span className="text-[13px] font-medium text-gray-500 whitespace-nowrap">수입</span>
                  <span className="text-[16px] font-bold leading-tight tracking-tight text-green-600 whitespace-nowrap">
                    {formatMoney(summary.income)}
                  </span>
                </div>
              </div>
            </div>

            {/* 스마트 인사이트 카드 */}
            <div className="mb-5 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm">
              {/* 전월 대비 분석 row */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="shrink-0 text-xl" role="img" aria-label="insight">
                    🐱
                  </span>
                  <span className="truncate text-[13px] font-medium text-gray-700">{comparisonText}</span>
                </div>
                <Link
                  href={`/ledger/analysis${monthQuery}`}
                  className="shrink-0 rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                >
                  가계부 분석
                </Link>
              </div>
            </div>
          </>
        )}

        {/* 툴바: 뷰 전환 (목록 / 달력), 필터, 검색, 추가 */}
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {/* 세그먼트 버튼 (목록 / 달력 — 미분류 연도 전체 모드에서는 목록 고정) */}
            {!isTaxUnmappedMode && (
              <div className="flex items-center rounded-xl border border-gray-200 bg-gray-100 p-1">
                <button
                  type="button"
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
                    view === 'list' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-900'
                  }`}
                  onClick={() => setView('list')}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="8" y1="6" x2="21" y2="6" />
                    <line x1="8" y1="12" x2="21" y2="12" />
                    <line x1="8" y1="18" x2="21" y2="18" />
                    <line x1="3" y1="6" x2="3.01" y2="6" />
                    <line x1="3" y1="12" x2="3.01" y2="12" />
                    <line x1="3" y1="18" x2="3.01" y2="18" />
                  </svg>
                  목록
                </button>
                <button
                  type="button"
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
                    view === 'calendar' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-900'
                  }`}
                  onClick={() => setView('calendar')}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                    <line x1="16" y1="2" x2="16" y2="6" />
                    <line x1="8" y1="2" x2="8" y2="6" />
                    <line x1="3" y1="10" x2="21" y2="10" />
                  </svg>
                  달력
                </button>
              </div>
            )}

            {/* 필터 셀렉트 */}
            <div className="relative">
              <select
                value={activeFilterType}
                onChange={(e) => handleFilterChange(e.target.value as FilterType)}
                className="cursor-pointer appearance-none rounded-xl border border-gray-200 bg-white px-3 py-1.5 pr-6 text-base sm:text-xs font-semibold text-gray-700 transition-colors focus:border-blue-500 focus:outline-none min-h-[36px]"
              >
                <option value="all">필터 ∨</option>
                <option value="expense">지출만</option>
                <option value="income">수입만</option>
                <option value="transfer">이체만</option>
                <option value="card_bill_payment">카드대금 납부만</option>
                <option value="tax_unmapped">연말정산 미분류만</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* 검색 토글 버튼 */}
            <button
              type="button"
              onClick={() => setShowSearch(!showSearch)}
              className={`flex h-9 w-9 items-center justify-center rounded-xl border transition-all active:scale-90 touch-manipulation ${
                showSearch
                  ? 'border-gray-900 bg-gray-900 text-white'
                  : 'border-gray-200 bg-white text-gray-500 hover:text-gray-900'
              }`}
              aria-label="검색"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
            </button>

            {/* 거래 추가 버튼 */}
            <button
              type="button"
              onClick={() => openCreateForm()}
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white shadow-md shadow-blue-600/30 transition-all hover:bg-blue-500 active:scale-90 touch-manipulation"
              aria-label="거래 추가"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
            </button>
          </div>
        </div>

        {/* 펼침 검색 바 */}
        {showSearch && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-gray-400">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              type="text"
              placeholder="내역, 가맹점, 메모 검색..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-transparent text-base sm:text-xs text-gray-900 placeholder-gray-400 focus:outline-none"
              autoFocus
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="text-xs text-gray-500 hover:text-gray-900"
              >
                ✕
              </button>
            )}
          </div>
        )}

        {/* 컨텐츠 뷰 */}
        {loading ? (
          <div className="py-20 text-center text-sm text-gray-500">로딩 중...</div>
        ) : !isTaxUnmappedMode && view === 'calendar' ? (
          <div className="space-y-4">
            <LedgerCalendar
              year={year}
              month={month}
              dailyTotals={dailyTotals}
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
              darkMode={true}
            />

            {selectedDate && (
              <div className="rounded-2xl border border-gray-200 bg-white p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-gray-700">
                      {formatGroupDateHeader(selectedDate)}
                    </h3>
                    <button
                      type="button"
                      onClick={() => openCreateForm(selectedDate)}
                      className="rounded-lg bg-blue-50 border border-blue-200 px-2 py-0.5 text-[11px] font-semibold text-blue-600 hover:text-blue-700 hover:bg-blue-100 active:scale-95 touch-manipulation transition-all"
                    >
                      + 추가
                    </button>
                  </div>
                  {dailyTotals[selectedDate] && (() => {
                    const selIncome = dailyTotals[selectedDate].income;
                    const selExpense = dailyTotals[selectedDate].expense;
                    const selTransfer = dailyTotals[selectedDate].transactions
                      .filter((t) => t.type === 'transfer')
                      .reduce((s, t) => s + Number(t.amount), 0);

                    return (
                      <div className="flex items-center gap-2.5 text-xs sm:text-[13px] font-semibold">
                        {selIncome > 0 && (
                          <span className="text-green-600">수입 {formatMoney(selIncome)}</span>
                        )}
                        {selExpense > 0 && (
                          <span className="text-gray-700">지출 {formatMoney(selExpense)}</span>
                        )}
                        {selIncome === 0 && selExpense === 0 && (
                          <span className="text-gray-500">
                            {selTransfer > 0 ? `이체 ${formatMoney(selTransfer)}` : '0원'}
                          </span>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {dailyTotals[selectedDate]?.transactions.length ? (
                  <div className="space-y-1">
                    {dailyTotals[selectedDate].transactions.map((tx) => {
                      const visual = getTransactionVisual(tx);
                      const isIncome = tx.type === 'income';
                      // 반환예정 이체·반환입금은 손익이 아닌 계좌 이동이라 이체 행처럼 중립 표시한다.
                      const isTransfer = tx.type === 'transfer' || tx.type === 'reimbursement_out' || tx.type === 'reimbursement_in';
                      const primaryLabel =
                        tx.merchant ||
                        tx.memo ||
                        (tx.category.parent_name
                          ? `${tx.category.parent_name} › ${tx.category.name}`
                          : tx.category.name);
                      const secondaryLabel = [tx.category.name, tx.type === 'card_bill_payment' ? tx.card?.name : null, tx.account_name]
                        .filter(Boolean).join(' | ');

                      return (
                        <div
                          key={tx.id}
                          onClick={() => openEditForm(tx)}
                          className="flex cursor-pointer items-center justify-between rounded-xl px-2 py-2.5 transition-colors hover:bg-gray-50 active:bg-gray-100"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <div
                              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg ${visual.bg}`}
                            >
                              {visual.icon}
                            </div>
                            <div className="min-w-0">
                              <div className="truncate text-[15px] font-medium tracking-tight text-gray-900">
                                {primaryLabel}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
                                <span className="truncate">{secondaryLabel}</span>
                                {tx.exclude_from_stats && (
                                  <span className="shrink-0 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-amber-700">
                                    지출 제외 · 소득공제
                                  </span>
                                )}
                                {renderSettlementMeta(tx)}
                                {renderTransactionTagBadges(tx.tags)}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 flex-col items-end gap-1 text-right">
                            <div
                              className={`text-[15px] font-bold tracking-tight ${
                                isIncome
                                  ? 'text-green-600'
                                  : tx.exclude_from_stats
                                    ? 'text-gray-400'
                                    : isTransfer || tx.type === 'card_bill_payment'
                                      ? 'text-gray-600'
                                      : 'text-gray-900'
                              }`}
                            >
                              {isIncome ? `+${formatMoney(tx.amount)}` : isTransfer ? `↔${formatMoney(tx.amount)}` : `-${formatMoney(tx.amount)}`}
                            </div>
                            {canReceiveSettlement(tx) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openSettlementForm(tx);
                                }}
                                className="rounded-md border border-cyan-300 bg-cyan-50 px-2 py-0.5 text-[11px] font-semibold text-cyan-700 transition-colors hover:bg-cyan-100"
                              >
                                정산 받기
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-6 text-center text-xs text-gray-500">
                    거래 내역이 없습니다.
                  </div>
                )}
              </div>
            )}
          </div>
        ) : filteredTransactions.length === 0 ? (
          isTaxUnmappedMode ? (
            <div className="my-10 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-8 text-center">
              <div className="mb-2 text-3xl">🎉</div>
              <div className="text-base font-semibold text-emerald-900">
                {year}년 연말정산 미분류 지출이 0건입니다
              </div>
              <p className="mt-1 text-xs text-emerald-800/80">
                모든 지출이 공제 유형 또는 제외 항목으로 정리되었습니다.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <Link
                  href="/ledger/tax-card"
                  className="inline-flex h-10 items-center justify-center rounded-xl bg-emerald-600 px-4 text-xs font-bold text-white shadow-sm transition-colors hover:bg-emerald-500"
                >
                  연말정산 트래커로 돌아가기
                </Link>
                <button
                  type="button"
                  onClick={() => handleFilterChange('all')}
                  className="inline-flex h-10 items-center justify-center rounded-xl border border-gray-300 bg-white px-4 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                >
                  일반 가계부 보기
                </button>
              </div>
            </div>
          ) : (
            <div className="my-10 rounded-2xl border border-gray-200 bg-white p-8 text-center">
              <div className="mb-2 text-3xl">📝</div>
              <div className="text-base font-semibold text-gray-900">거래 내역이 없습니다</div>
              <p className="mt-1 text-xs text-gray-500">첫 수입/지출을 기록해보세요.</p>
              <button
                type="button"
                onClick={() => openCreateForm()}
                className="mt-4 inline-flex h-10 items-center justify-center rounded-xl bg-blue-600 px-5 text-xs font-bold text-white shadow-md shadow-blue-600/30 transition-all hover:bg-blue-500 active:scale-95 touch-manipulation"
              >
                + 거래 추가
              </button>
            </div>
          )
        ) : (
          <div className="space-y-5">
            {sortedDates.map((date) => {
              const dayGroup = dailyTotals[date];
              const transactionsForDate = dayGroup.transactions;
              const dayIncome = transactionsForDate
                .filter((t) => t.type === 'income')
                .reduce((s, t) => s + Number(t.amount), 0);
              const dayExpense = transactionsForDate
                .filter((t) => t.type === 'expense' && !t.exclude_from_stats)
                .reduce((s, t) => s + Number(t.amount), 0);
              const dayTransfer = transactionsForDate
                .filter((t) => t.type === 'transfer')
                .reduce((s, t) => s + Number(t.amount), 0);

              return (
                <div key={date}>
                  {/* 날짜 헤더 & 일별 수입/지출 */}
                  <div className="flex items-center justify-between pb-1.5 pt-1">
                    <span className="text-[13px] font-semibold text-gray-500">
                      {formatGroupDateHeader(date, isTaxUnmappedMode)}
                    </span>
                    <div className="flex items-center gap-2.5 text-xs sm:text-[13px] font-semibold">
                      {dayIncome > 0 && (
                        <span className="text-green-600">수입 {formatMoney(dayIncome)}</span>
                      )}
                      {dayExpense > 0 && (
                        <span className="text-gray-700">지출 {formatMoney(dayExpense)}</span>
                      )}
                      {dayIncome === 0 && dayExpense === 0 && (
                        <span className="text-gray-500">
                          {dayTransfer > 0 ? `이체 ${formatMoney(dayTransfer)}` : '0원'}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* 해당 일자의 거래 목록 */}
                  <div className="space-y-0.5">
                    {transactionsForDate.map((tx) => {
                      const visual = getTransactionVisual(tx);
                      const isIncome = tx.type === 'income';
                      // 반환예정 이체·반환입금은 손익이 아닌 계좌 이동이라 이체 행처럼 중립 표시한다.
                      const isTransfer = tx.type === 'transfer' || tx.type === 'reimbursement_out' || tx.type === 'reimbursement_in';
                      const primaryLabel =
                        tx.merchant ||
                        tx.memo ||
                        (tx.category.parent_name
                          ? `${tx.category.parent_name} › ${tx.category.name}`
                          : tx.category.name);
                      const secondaryLabel = [
                        tx.category.name,
                        tx.payment_method?.name,
                        tx.type === 'card_bill_payment' ? tx.card?.name : null,
                        tx.account_name,
                      ]
                        .filter(Boolean)
                        .join(' | ');
                      const canQuickCashReceipt =
                        !tx.card && isCashReceiptEligiblePayment(tx.payment_method?.name);
                      const isRowUpdating = updatingTxId === tx.id;

                      return (
                        <div
                          key={tx.id}
                          onClick={() => openEditForm(tx)}
                          className={`cursor-pointer rounded-xl px-1.5 py-2.5 transition-colors hover:bg-gray-50 active:bg-gray-100 ${
                            isTaxUnmappedMode ? 'border border-gray-100 bg-white px-3 mb-2 shadow-xs' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex min-w-0 items-center gap-3">
                              <div
                                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg ${visual.bg}`}
                              >
                                {visual.icon}
                              </div>
                              <div className="min-w-0">
                                <div className="truncate text-[15px] font-medium tracking-tight text-gray-900">
                                  {primaryLabel}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
                                  <span className="truncate">{secondaryLabel}</span>
                                  {tx.exclude_from_stats && (
                                    <span className="shrink-0 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-amber-700">
                                      지출 제외 · 소득공제
                                    </span>
                                  )}
                                  {renderSettlementMeta(tx)}
                                  {renderTransactionTagBadges(tx.tags)}
                                </div>
                              </div>
                            </div>

                            <div className="flex shrink-0 flex-col items-end gap-1 pl-3 text-right">
                              <div
                                className={`text-[15px] font-bold tracking-tight ${
                                  isIncome
                                    ? 'text-green-600'
                                    : tx.exclude_from_stats
                                      ? 'text-gray-400'
                                      : isTransfer || tx.type === 'card_bill_payment'
                                        ? 'text-gray-600'
                                        : 'text-gray-900'
                                }`}
                              >
                                {isIncome ? `+${formatMoney(tx.amount)}` : isTransfer ? `↔${formatMoney(tx.amount)}` : `-${formatMoney(tx.amount)}`}
                              </div>
                              {!isTaxUnmappedMode && canReceiveSettlement(tx) && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openSettlementForm(tx);
                                  }}
                                  className="rounded-md border border-cyan-300 bg-cyan-50 px-2 py-0.5 text-[11px] font-semibold text-cyan-700 transition-colors hover:bg-cyan-100"
                                >
                                  정산 받기
                                </button>
                              )}
                            </div>
                          </div>

                          {isTaxUnmappedMode && (
                            <div
                              className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-gray-100 pt-2"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {canQuickCashReceipt && (
                                <button
                                  type="button"
                                  disabled={isRowUpdating}
                                  onClick={() => handleQuickTaxTag(tx, CASH_RECEIPT_TAG)}
                                  className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:opacity-50"
                                >
                                  🧾 현금영수증 30%
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isRowUpdating}
                                onClick={() => handleQuickTaxTag(tx, CASH_RECEIPT_UNISSUED_TAG)}
                                className="rounded-lg border border-slate-300 bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-200 disabled:opacity-50"
                              >
                                🚫 {canQuickCashReceipt ? '미발급 확정' : '공제 제외 확정'}
                              </button>
                              {TAX_DEDUCTION_TAGS.map((meta) => (
                                <button
                                  key={meta.tag}
                                  type="button"
                                  disabled={isRowUpdating}
                                  onClick={() => handleQuickTaxTag(tx, meta.tag)}
                                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                                    meta.tag === '전통시장'
                                      ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                      : 'border-violet-300 bg-violet-50 text-violet-800 hover:bg-violet-100'
                                  }`}
                                >
                                  {meta.icon} {meta.label} {meta.ratePercent}%
                                </button>
                              ))}
                              {isRowUpdating && (
                                <span className="ml-auto text-[11px] text-gray-400">처리 중...</span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 모바일 하단 플로팅 거래 추가 버튼 (FAB): .mobile-nav(약 5.25rem) 위로 여백 확보 */}
        <div className="fixed bottom-[calc(6rem+max(10px,env(safe-area-inset-bottom,0px)))] right-4 z-40 lg:hidden">
          <button
            type="button"
            onClick={() => openCreateForm(view === 'calendar' && selectedDate ? selectedDate : undefined)}
            className="flex items-center gap-2 rounded-full bg-blue-600 px-4 py-3 text-sm font-bold text-white shadow-xl shadow-blue-600/40 transition-all hover:bg-blue-500 active:scale-95 touch-manipulation border border-blue-400/30"
            aria-label="거래 추가"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            <span>거래 추가</span>
          </button>
        </div>

        {/* 거래 등록/수정 모달 */}
        <TransactionFormModal
          open={showForm}
          transaction={editingTransaction}
          presetSettlementTarget={settlementTarget}
          presetDate={formDate}
          onClose={closeForm}
          onSaved={load}
          onDelete={handleDelete}
        />
      </div>
    </div>
  );
}
