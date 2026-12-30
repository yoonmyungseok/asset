'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import MonthNavigator from '@/components/ledger/MonthNavigator';
import { useLedgerMonth } from '@/hooks/useLedgerMonth';
import type { Budget, CategoryTree } from '@/types/api';
import { formatMoney } from '@/lib/utils/format';

export default function LedgerBudgetsPage() {
  const { year, month, monthQuery } = useLedgerMonth();
  const [parents, setParents] = useState<CategoryTree[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const [categories, budgetList] = await Promise.all([
        api.getCategories(true),
        api.getBudgets(year, month),
      ]);
      const expenseParents = categories.filter(
        (category) => category.parent_id === null && category.type === 'expense',
      );
      setParents(expenseParents);
      setBudgets(budgetList.items);
      setDrafts((prev) => {
        const next: Record<number, string> = {};
        for (const item of budgetList.items) {
          next[item.category_id] = prev[item.category_id] ?? item.budget;
        }
        return next;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : '예산 데이터를 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, [year, month]);

  useEffect(() => {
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

  const budgetByCategory = new Map(budgets.map((item) => [item.category_id, item]));

  const handleSave = async (categoryId: number) => {
    const raw = (drafts[categoryId] ?? '').replace(/,/g, '').trim();
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount < 0) {
      setError('예산 금액은 0 이상의 숫자로 입력하세요.');
      return;
    }
    setSavingId(categoryId);
    setError(null);
    try {
      await api.upsertBudget({ category_id: categoryId, year, month, amount });
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장에 실패했습니다.');
    } finally {
      setSavingId(null);
    }
  };

  const handleDelete = async (id: number) => {
    setSavingId(id);
    setError(null);
    try {
      await api.deleteBudget(id);
      await loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : '삭제에 실패했습니다.');
    } finally {
      setSavingId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[60vh] w-full items-center justify-center bg-[#121316] text-sm text-gray-400">
        <div className="flex items-center gap-2">
          <div className="h-4 w-4 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
          <span>예산 데이터를 불러오는 중...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full min-h-screen bg-[#121316] p-4 pb-[calc(7.2rem+max(12px,env(safe-area-inset-bottom,0px)))] lg:p-6 lg:pb-6 font-sans text-gray-200 overflow-x-hidden">
      <header className="mb-6 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-bold tracking-tight text-white lg:text-2xl">월 예산</h1>
        <div className="flex flex-wrap gap-2">
          <Link
            href={`/ledger${monthQuery}`}
            className="flex items-center gap-1 rounded-xl border border-[#272a33] bg-[#1a1c22] px-3.5 py-2 text-sm font-semibold text-gray-300 transition-colors hover:bg-[#252834] hover:text-white"
          >
            <span>←</span> 거래목록
          </Link>
          <Link
            href={`/ledger/analysis${monthQuery}`}
            className="flex items-center gap-1 rounded-xl border border-[#272a33] bg-[#1a1c22] px-3.5 py-2 text-sm font-semibold text-gray-300 transition-colors hover:bg-[#252834] hover:text-white"
          >
            가계부 분석
          </Link>
        </div>
      </header>

      <div className="mb-4">
        <MonthNavigator />
      </div>

      {error && (
        <p role="alert" className="mb-4 rounded-xl border border-red-900/50 bg-red-950/40 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      )}

      <section aria-label="카테고리별 월 예산" className="mb-4 rounded-2xl border border-[#272a33] bg-[#1c1e24] p-5 shadow-sm">
        <p className="mb-4 text-xs leading-relaxed text-gray-400">
          최상위 지출 카테고리 단위로 월 예산을 설정합니다. 실적은 결제 총액 기준이며,
          예산을 초과한 항목은 적자 대응 추천(M3-4)의 근거로 사용됩니다. 참고용 시뮬레이션이며 투자자문·매매 권유가 아닙니다.
        </p>
        <ul className="flex flex-col gap-3">
          {parents.map((parent) => {
            const item = budgetByCategory.get(parent.id);
            const usage = item?.usage_rate_percent == null ? null : Number(item.usage_rate_percent);
            const over = usage != null && usage > 100;
            return (
              <li key={parent.id} className="rounded-xl border border-[#272a33] bg-[#121316] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-bold text-white">{parent.name}</span>
                  {item ? (
                    <span className={`text-xs font-semibold ${over ? 'text-red-400' : 'text-gray-400'}`}>
                      {formatMoney(item.spent)} / {formatMoney(item.budget)}
                      {usage != null && ` (${usage}%)`}
                      {item.is_overrun && ` · ${formatMoney(item.overrun)} 초과`}
                    </span>
                  ) : (
                    <span className="text-xs text-gray-500">예산 미설정</span>
                  )}
                </div>
                {item && usage != null && (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#272a33]" aria-hidden="true">
                    <div
                      className={`h-full rounded-full ${over ? 'bg-red-500' : 'bg-blue-500'}`}
                      style={{ width: `${Math.min(100, usage)}%` }}
                    />
                  </div>
                )}
                <div className="mt-3 flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    inputMode="numeric"
                    value={drafts[parent.id] ?? item?.budget ?? ''}
                    onChange={(e) =>
                      setDrafts((prev) => ({ ...prev, [parent.id]: e.target.value }))
                    }
                    placeholder="월 예산 금액"
                    aria-label={`${parent.name} 예산 금액`}
                    className="w-full min-w-0 flex-1 rounded-xl border border-[#272a33] bg-[#1a1c22] px-3 py-2 text-sm text-white placeholder:text-gray-600"
                  />
                  <button
                    type="button"
                    onClick={() => handleSave(parent.id)}
                    disabled={savingId === parent.id}
                    className="shrink-0 rounded-xl bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-50"
                  >
                    {savingId === parent.id ? '저장 중...' : '저장'}
                  </button>
                  {item && (
                    <button
                      type="button"
                      onClick={() => handleDelete(item.id)}
                      disabled={savingId === item.id}
                      aria-label={`${parent.name} 예산 삭제`}
                      className="shrink-0 rounded-xl border border-[#272a33] bg-[#1a1c22] px-3 py-2 text-sm font-semibold text-gray-400 transition-colors hover:text-white disabled:opacity-50"
                    >
                      삭제
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
