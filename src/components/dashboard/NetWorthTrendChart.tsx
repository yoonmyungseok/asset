'use client';

import { useCallback, useMemo, useState } from 'react';
import {
  Area,
  ComposedChart,
  Line,
  ResponsiveContainer,
} from 'recharts';
import { api } from '@/lib/api/client';
import { DashboardPlaceholder, DashboardQueryError } from './DashboardLoadState';
import { useDashboardQuery } from './useDashboardQuery';
import type { DashboardOverview } from '@/types/api';
import { dedupeByChartDate, formatMoney, formatPercent } from '@/lib/utils/format';
import {
  CHART_MARGIN,
  CHART_SERIES,
  ChartCartesianGrid,
  ChartLineTooltip,
  ChartXAxis,
  ChartYAxis,
  LINE_ACTIVE_DOT,
  LineAreaGradient,
  lineGradientId,
} from '@/components/charts/chart-ui';

export type NetWorthTrendRange = '1M' | '3M' | '6M' | '1Y' | 'all';

const RANGE_OPTIONS: { key: NetWorthTrendRange; label: string }[] = [
  { key: '1M', label: '1개월' },
  { key: '3M', label: '3개월' },
  { key: '6M', label: '6개월' },
  { key: '1Y', label: '1년' },
  { key: 'all', label: '전체' },
];

const RANGE_DAYS: Record<Exclude<NetWorthTrendRange, 'all'>, number> = {
  '1M': 30,
  '3M': 90,
  '6M': 180,
  '1Y': 365,
};

const SERIES = [
  { key: 'net_worth' as const, label: '순자산', color: CHART_SERIES.primary },
  { key: 'total_assets' as const, label: '총자산', color: CHART_SERIES.success },
  { key: 'total_liabilities' as const, label: '총부채', color: CHART_SERIES.danger },
];

type SeriesKey = (typeof SERIES)[number]['key'];

function toDateOnly(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function rangeToQuery(range: NetWorthTrendRange): { from?: string; to?: string; range?: 'all' } {
  if (range === 'all') {
    return { range: 'all' };
  }
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - RANGE_DAYS[range]);
  return { from: toDateOnly(from), to: toDateOnly(to) };
}

function NetWorthDelta({ delta }: { delta: NonNullable<DashboardOverview['net_worth_delta']> }) {
  const amount = Number(delta.change_amount);
  const rate = Number(delta.change_rate);
  const colorClass =
    amount === 0 && rate === 0 ? 'text-muted' : amount >= 0 ? 'text-success' : 'text-danger';
  const sign = amount > 0 ? '+' : '';
  const previousDate = delta.previous_date.slice(0, 10);

  return (
    <p className={`text-[13px] ${colorClass}`}>
      <span className="text-muted">
        직전 스냅샷 대비 (<time dateTime={previousDate}>{previousDate.replace(/-/g, '.')}</time>)
      </span>{' '}
      {sign}{formatMoney(delta.change_amount)} ({formatPercent(delta.change_rate)})
    </p>
  );
}

export function NetWorthTrendChart({
  overview,
}: {
  overview: Pick<DashboardOverview, 'net_worth' | 'net_worth_delta'>;
}) {
  const [period, setPeriod] = useState<NetWorthTrendRange>('1M');
  const [visible, setVisible] = useState<Record<SeriesKey, boolean>>({
    net_worth: true,
    total_assets: false,
    total_liabilities: false,
  });
  const requestTrend = useCallback(async () => {
    const query = rangeToQuery(period);
    const result = await api.getNetWorthTrend(query.from, query.to, query.range);
    return dedupeByChartDate(result.data, (point) => point.date);
  }, [period]);
  const { data: trend, status, reload } = useDashboardQuery(requestTrend);

  const toggleSeries = (key: SeriesKey) => {
    setVisible((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const netWorthGradientId = lineGradientId('net-worth');

  const chartData = useMemo(
    () =>
      (trend ?? []).map((point) => ({
        ...point,
        date: String(point.date).slice(0, 10),
        net_worth: Number(point.net_worth),
        total_assets: Number(point.total_assets),
        total_liabilities: Number(point.total_liabilities),
      })),
    [trend],
  );

  return (
    <div className="card">
      {/* 현재 금액과 직전 스냅샷 비교에는 차트 조회 기간과 별개인 overview 응답을 사용한다. */}
      <div className="mb-4">
        <h3 className="section-title">총 순자산</h3>
        <p className="mb-2 text-3xl font-bold tabular-nums text-primary sm:text-4xl">
          {formatMoney(overview.net_worth.net_worth)}
        </p>
        {overview.net_worth_delta && <NetWorthDelta delta={overview.net_worth_delta} />}
      </div>

      <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <h4 className="section-title mt-0">순자산 추이</h4>
        <div className="view-toggle w-fit max-w-full flex-wrap" role="group" aria-label="순자산 추이 조회 기간">
          {RANGE_OPTIONS.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              className={period === key ? 'active' : ''}
              aria-pressed={period === key}
              onClick={() => setPeriod(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="view-toggle mb-3 w-fit max-w-full flex-wrap">
        {SERIES.map(({ key, label, color }) => (
          <button
            key={key}
            type="button"
            className={`flex items-center gap-1.5 ${visible[key] ? 'active' : ''}`}
            onClick={() => toggleSeries(key)}
            aria-pressed={visible[key]}
            aria-label={label}
          >
            <span
              className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: color }}
              aria-hidden
            />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div className="chart-container">
        {status === 'loading' ? (
          <div role="status" aria-label="순자산 추이 조회 중" className="h-full">
            <DashboardPlaceholder className="h-full" />
          </div>
        ) : status === 'error' ? (
          <DashboardQueryError message="순자산 추이를 불러오지 못했습니다." onRetry={reload} />
        ) : chartData.length === 0 ? (
          // 기간 내 기록이 없으면 빈 차트 대신 안내를 표시한다.
          <p className="text-muted text-[13px]">표시할 순자산 기록이 없습니다.</p>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData} margin={CHART_MARGIN}>
              <defs>
                {visible.net_worth ? (
                  <LineAreaGradient id={netWorthGradientId} color={CHART_SERIES.primary} />
                ) : null}
              </defs>
              <ChartCartesianGrid />
              <ChartXAxis dataKey="date" />
              <ChartYAxis />
              <ChartLineTooltip />
              {visible.net_worth ? (
                <>
                  <Area
                    type="monotone"
                    dataKey="net_worth"
                    fill={`url(#${netWorthGradientId})`}
                    stroke="none"
                    dot={false}
                    activeDot={false}
                    isAnimationActive={false}
                    legendType="none"
                    tooltipType="none"
                  />
                  <Line
                    type="monotone"
                    dataKey="net_worth"
                    name="순자산"
                    stroke={CHART_SERIES.primary}
                    strokeWidth={2.5}
                    dot={false}
                    activeDot={{ ...LINE_ACTIVE_DOT, fill: CHART_SERIES.primary }}
                    isAnimationActive={false}
                  />
                </>
              ) : null}
              {SERIES.filter((s) => s.key !== 'net_worth').map(({ key, label, color }) =>
                visible[key] ? (
                  <Line
                    key={key}
                    type="monotone"
                    dataKey={key}
                    name={label}
                    stroke={color}
                    strokeWidth={2}
                    dot={false}
                    activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff', fill: color }}
                    isAnimationActive={false}
                  />
                ) : null,
              )}
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
