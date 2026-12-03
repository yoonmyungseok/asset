'use client';

import { useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { DashboardOverview } from '@/types/api';
import { CATEGORY_LABELS, formatMoney, formatMoneyCompact } from '@/lib/utils/format';
import { ChartValueTooltip } from '@/components/charts/chart-ui';
import styles from './AssetAllocationChart.module.css';

const CATEGORY_ORDER = ['investment', 'crypto', 'pension', 'deposit', 'cash'] as const;

const CATEGORY_COLORS: Record<string, string> = {
  investment: '#2563eb',
  crypto: '#f59e0b',
  pension: '#7c3aed',
  deposit: '#d97706',
  cash: '#16a34a',
};

const FALLBACK_COLORS = ['#0891b2', '#db2777', '#ca8a04', '#64748b'];

type AllocationSlice = {
  category: string;
  name: string;
  value: number;
};

export function aggregateAccountsByCategory(
  accounts: DashboardOverview['accounts_summary'],
): AllocationSlice[] {
  const sums = new Map<string, number>();
  for (const a of accounts) {
    // 거래소 계좌 전체를 다른 투자 계좌와 구분해 보여준다.
    const cat = a.type === '암호화폐 거래소' ? 'crypto' : a.category || 'other';
    sums.set(cat, (sums.get(cat) ?? 0) + Number(a.total_value));
  }

  const slices = [...sums.entries()]
    .filter(([, value]) => value > 0)
    .map(([category, value]) => ({
      category,
      name: CATEGORY_LABELS[category] || category,
      value,
    }));

  slices.sort((a, b) => {
    const ai = CATEGORY_ORDER.indexOf(a.category as (typeof CATEGORY_ORDER)[number]);
    const bi = CATEGORY_ORDER.indexOf(b.category as (typeof CATEGORY_ORDER)[number]);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return b.value - a.value;
  });

  return slices;
}

function colorForCategory(category: string, index: number): string {
  return CATEGORY_COLORS[category] ?? FALLBACK_COLORS[index % FALLBACK_COLORS.length];
}

function buildCategorySummaryText(slices: AllocationSlice[], totalAssets: string): string {
  const total = Number(totalAssets);
  if (slices.length === 0 || total <= 0) return '표시할 자산 비중이 없습니다.';

  const top = slices.slice(0, 2);
  return top
    .map((s) => {
      const pct = (s.value / total) * 100;
      return `${s.name} ${pct.toFixed(1)}%`;
    })
    .join(' / ');
}

type AssetAllocationChartProps = {
  accountsSummary: DashboardOverview['accounts_summary'];
  totalAssets: string;
};

export function AssetAllocationChart({
  accountsSummary,
  totalAssets,
}: AssetAllocationChartProps) {
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const slices = aggregateAccountsByCategory(accountsSummary);
  const total = Number(totalAssets);

  const chartData = slices.map((slice, i) => ({
    ...slice,
    color: colorForCategory(slice.category, i),
    ratio: total > 0 ? (slice.value / total) * 100 : 0,
  }));
  // 같은 총자산을 기준으로 계산하므로 평가액이 큰 순서가 비중이 큰 순서다.
  const rankedChartData = [...chartData].sort((a, b) => b.value - a.value);
  const summaryText = buildCategorySummaryText(rankedChartData, totalAssets);

  return (
    <div className="card">
      <h3 className="section-title mt-0">자산 비중</h3>
      <div className={styles.content}>
        {slices.length === 0 ? (
          <div className="flex h-full items-center justify-center text-muted text-[13px]">
            계좌 데이터가 없습니다.
          </div>
        ) : (
          <>
            <div className={styles.donut}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={chartData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius="62%"
                    outerRadius="88%"
                    paddingAngle={3}
                    stroke="none"
                    onMouseEnter={(_, index) => setActiveCategory(chartData[index].category)}
                    onMouseLeave={() => setActiveCategory(null)}
                  >
                    {chartData.map((slice) => (
                      <Cell
                        key={slice.category}
                        fill={slice.color}
                        opacity={
                          activeCategory === null || activeCategory === slice.category ? 1 : 0.4
                        }
                        style={{ transition: 'opacity 0.2s ease' }}
                      />
                    ))}
                  </Pie>
                  <Tooltip content={<ChartValueTooltip />} />
                  <text x="50%" y="46%" textAnchor="middle" className={styles.donutLabel}>
                    총 자산
                  </text>
                  <text x="50%" y="56%" textAnchor="middle" className={styles.donutValue}>
                    {formatMoneyCompact(totalAssets)}
                  </text>
                </PieChart>
              </ResponsiveContainer>
            </div>
            {/* 도넛은 기존 분류 순서를 유지하고 표는 반올림 전 평가액 순으로 표시한다. */}
            <table className={styles.legend} aria-label="자산 비중 목록">
              <thead>
                <tr>
                  <th scope="col">항목명</th>
                  <th scope="col">비중</th>
                  <th scope="col">평가액</th>
                </tr>
              </thead>
              <tbody>
                {rankedChartData.map((slice) => (
                  <tr
                    key={slice.category}
                    className={activeCategory === slice.category ? styles.active : undefined}
                    onMouseEnter={() => setActiveCategory(slice.category)}
                    onMouseLeave={() => setActiveCategory(null)}
                  >
                    <th scope="row">
                      <span className={styles.name}>
                        <span className={styles.dot} style={{ backgroundColor: slice.color }} aria-hidden />
                        <span>{slice.name}</span>
                      </span>
                    </th>
                    <td>{slice.ratio.toFixed(1)}%</td>
                    <td>{formatMoney(slice.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
      <p className="text-muted text-center text-[13px]">{summaryText}</p>
    </div>
  );
}
