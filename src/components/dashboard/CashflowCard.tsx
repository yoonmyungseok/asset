'use client';

import { Card } from '@astryxdesign/core/Card';
import { DashboardPlaceholder, DashboardQueryError } from './DashboardLoadState';
import type { DashboardQuery } from './useDashboardQuery';
import { CashflowTrendChart } from './CashflowTrendChart';
import type { CashflowTrendPoint, DashboardOverview } from '@/types/api';
import { formatMoney } from '@/lib/utils/format';

export function formatAsOf(iso: string): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function RateSubline({
  rate,
  positiveIsGood,
}: {
  rate: string;
  positiveIsGood: boolean;
}) {
  const rateNum = Number(rate);
  const isGood = positiveIsGood ? rateNum > 0 : rateNum < 0;
  const colorClass = rateNum === 0 ? 'text-muted' : isGood ? 'text-success' : 'text-danger';
  const sign = rateNum > 0 ? '+' : '';

  return (
    <div className={`text-[13px] ${colorClass}`}>
      <span className="text-muted">전월 대비 </span>
      {sign}{rate}%
    </div>
  );
}

export function CashflowCard({
  overview,
  trend,
}: {
  overview: DashboardOverview;
  trend: DashboardQuery<{ data: CashflowTrendPoint[] }>;
}) {
  const { cashflow, cashflow_comparison: comparison } = overview;
  const previousIncome = Number(comparison?.prev_month_income ?? 0);
  const previousExpense = Number(comparison?.prev_month_expense ?? 0);
  const previousNet = previousIncome - previousExpense;
  const currentNet = Number(cashflow.net);

  // 기존 전월 비교 산식을 유지하고, 분모가 없는 항목의 비교값은 표시하지 않는다.
  const netRate = previousNet !== 0 ? (((currentNet - previousNet) / previousNet) * 100).toFixed(2) : null;
  const incomeRate = previousIncome > 0 ? comparison?.income_change_rate : null;
  const expenseRate = previousExpense > 0 ? comparison?.expense_change_rate : null;

  return (
    <Card className="card">
      <h3 className="section-title">이번 달 현금흐름</h3>
      <div className="mb-4 space-y-3">
        <div>
          <p className="text-muted text-[13px]">순현금흐름</p>
          <p className={`text-3xl font-bold tabular-nums ${currentNet > 0 ? 'text-success' : currentNet < 0 ? 'text-danger' : ''}`}>
            {currentNet > 0 ? '+' : ''}{formatMoney(cashflow.net)}
          </p>
          {netRate != null && <RateSubline rate={netRate} positiveIsGood />}
        </div>
        <dl className="grid grid-cols-2 gap-4">
          <div>
            <dt className="text-muted text-[13px]">이번 달 수입</dt>
            <dd className="font-semibold tabular-nums">{formatMoney(cashflow.total_income)}</dd>
            {incomeRate != null && <dd><RateSubline rate={incomeRate} positiveIsGood /></dd>}
          </div>
          <div>
            <dt className="text-muted text-[13px]">이번 달 지출</dt>
            <dd className="font-semibold tabular-nums">{formatMoney(cashflow.total_expense)}</dd>
            {expenseRate != null && <dd><RateSubline rate={expenseRate} positiveIsGood={false} /></dd>}
          </div>
        </dl>
      </div>

      <div className="border-t border-gray-200 pt-4">
        <h4 className="mb-3 text-sm font-semibold">최근 6개월</h4>
        {trend.status === 'loading' ? (
          <div role="status" aria-label="현금흐름 추이 조회 중">
            <DashboardPlaceholder className="chart-container" />
          </div>
        ) : trend.status === 'error' ? (
          <DashboardQueryError message="현금흐름 추이를 불러오지 못했습니다." onRetry={trend.reload} />
        ) : trend.data?.data.length ? (
          <CashflowTrendChart data={trend.data.data} />
        ) : (
          <p className="text-muted text-sm">표시할 현금흐름 데이터가 없습니다.</p>
        )}
      </div>
    </Card>
  );
}
