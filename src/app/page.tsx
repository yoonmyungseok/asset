'use client';

import Link from 'next/link';
import { Card } from '@astryxdesign/core/Card';
import { api } from '@/lib/api/client';
import { PageHeader } from '@/components/layout/AppLayout';
import { AssetAllocationChart } from '@/components/dashboard/AssetAllocationChart';
import { CashflowCard, formatAsOf } from '@/components/dashboard/CashflowCard';
import { InsightCards } from '@/components/dashboard/InsightCards';
import { TAX_TRACKER_YEAR, TaxCardSummary } from '@/components/dashboard/TaxCardSummary';
import { YearEndChecklistCard } from '@/components/dashboard/YearEndChecklistCard';
import { AiBriefingCard } from '@/components/dashboard/AiBriefingCard';
import { InvestmentSnapshot } from '@/components/dashboard/InvestmentSnapshot';
import { DashboardAlerts } from '@/components/dashboard/DashboardAlerts';
import { NetWorthTrendChart } from '@/components/dashboard/NetWorthTrendChart';
import { DashboardLoading, DashboardPlaceholder, DashboardQueryError } from '@/components/dashboard/DashboardLoadState';
import { useDashboardQuery } from '@/components/dashboard/useDashboardQuery';
import { formatMoney } from '@/lib/utils/format';
import styles from './dashboard.module.css';

const requestCashflow = () => api.getCashflowTrend(6);
const requestTaxTracker = () => api.getTaxCardTracker(TAX_TRACKER_YEAR);
const requestYearEndChecklist = () =>
  api.getYearEndChecklist(TAX_TRACKER_YEAR, new Date().getMonth() + 1);
const requestAiBriefing = () => api.getAiBriefing({ type: 'monthly' });

export default function DashboardPage() {
  const summary = useDashboardQuery(api.getDashboardOverview);
  const cashflow = useDashboardQuery(requestCashflow);
  const liabilities = useDashboardQuery(api.getLiabilities);
  const taxTracker = useDashboardQuery(requestTaxTracker);
  const performance = useDashboardQuery(api.getAccountPerformance);
  const yearEndChecklist = useDashboardQuery(requestYearEndChecklist);
  const aiBriefing = useDashboardQuery(requestAiBriefing);
  const overview = summary.data;

  // 요약만 화면 전체에 필요하며 나머지 조회 결과는 각 카드에서 처리한다.
  if (summary.status === 'loading' && !overview) return <DashboardLoading />;
  if (summary.status === 'error' || !overview) {
    return (
      <div className={styles.dashboard}>
        <PageHeader title="대시보드" />
        <div className="card">
          <DashboardQueryError message="대시보드 요약을 불러오지 못했습니다." onRetry={summary.reload} />
        </div>
      </div>
    );
  }

  return (
    <div className={styles.dashboard}>
      <PageHeader title="대시보드" />
      <DashboardAlerts overview={overview} />
      <p className="text-muted mb-4 text-[13px]">기준: {formatAsOf(overview.as_of)}</p>

      {/* 넓은 화면의 카드 묶음과 좁은 화면의 읽기 순서를 DOM 순서로 지정한다. */}
      <div className={styles.sections}>
        <div className={styles.assetRow}>
          <NetWorthTrendChart overview={overview} />
          <AssetAllocationChart
            accountsSummary={overview.accounts_summary}
            totalAssets={overview.net_worth.total_assets}
          />
        </div>

        <div className={styles.activityRow}>
          <CashflowCard overview={overview} trend={cashflow} />
          <InvestmentSnapshot
            items={performance.data}
            loading={performance.status === 'loading'}
            error={performance.status === 'error'}
            onRetry={performance.reload}
          />
        </div>

        <Card className={styles.card}>
          <h3 className="section-title">계좌별 자산</h3>
          {overview.accounts_summary.length > 0 ? (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr><th>계좌</th><th>유형</th><th>평가금액</th><th>비중</th></tr>
                </thead>
                <tbody>
                  {overview.accounts_summary.map((a) => (
                    <tr key={a.account_id}>
                      <td>
                        <Link href={`/investment/accounts/${a.account_id}`} className="font-medium text-primary">
                          {a.name}
                        </Link>
                      </td>
                      <td className="text-muted">{a.type}</td>
                      <td>{formatMoney(a.total_value)}</td>
                      <td>{a.ratio}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className={styles.empty}>표시할 계좌가 없습니다.</p>
          )}
        </Card>

        <Card className={styles.card}>
          <h3 className="section-title">부채 요약</h3>
          {liabilities.status === 'loading' ? (
            <div role="status" aria-label="부채 조회 중"><DashboardPlaceholder className="h-10" /></div>
          ) : liabilities.status === 'error' ? (
            <DashboardQueryError message="부채 내역을 불러오지 못했습니다." onRetry={liabilities.reload} />
          ) : liabilities.data?.length ? (
            <div className="grid grid-cols-2 gap-4 lg:flex lg:flex-wrap lg:gap-8">
              {liabilities.data.map((l) => (
                <div key={l.id}>
                  <div className="text-muted text-[13px]">{l.name}</div>
                  <div className="font-semibold">{formatMoney(l.current_balance)}</div>
                </div>
              ))}
              <div>
                <div className="text-muted text-[13px]">총 부채</div>
                <div className="text-danger font-semibold">
                  {formatMoney(overview.net_worth.total_liabilities)}
                </div>
              </div>
            </div>
          ) : (
            <p className={styles.empty}>등록된 부채가 없습니다.</p>
          )}
        </Card>

        <TaxCardSummary query={taxTracker} />

        <YearEndChecklistCard query={yearEndChecklist} />

        <AiBriefingCard query={aiBriefing} />

        <InsightCards overview={overview} />
      </div>
    </div>
  );
}
