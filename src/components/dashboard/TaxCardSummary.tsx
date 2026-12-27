'use client';

import Link from 'next/link';
import { Card } from '@astryxdesign/core/Card';
import { DashboardPlaceholder, DashboardQueryError } from './DashboardLoadState';
import type { DashboardQuery } from './useDashboardQuery';
import type { TaxCardTracker } from '@/types/api';
import { formatMoney } from '@/lib/utils/format';

/** 연말정산 카드 트래커가 바라보는 귀속연도. 2027년 확정 세법 반영 시 함께 갱신한다. */
export const TAX_TRACKER_YEAR = 2027;

export function TaxCardSummary({ query }: { query: DashboardQuery<TaxCardTracker> }) {
  const { data, status, reload } = query;

  if (status === 'loading' && !data) {
    return (
      <Card>
        <h3 className="section-title">연말정산 카드 공제 ({TAX_TRACKER_YEAR})</h3>
        <div role="status" aria-label="카드 공제 조회 중">
          <DashboardPlaceholder className="h-10" />
        </div>
      </Card>
    );
  }

  if (status === 'error' || !data) {
    return (
      <Card>
        <h3 className="section-title">연말정산 카드 공제 ({TAX_TRACKER_YEAR})</h3>
        <DashboardQueryError message="카드 공제 현황을 불러오지 못했습니다." onRetry={reload} />
        <Link href="/ledger/tax-card" className="font-medium text-primary text-[13px]">
          기준표·총급여 설정하기 →
        </Link>
      </Card>
    );
  }

  const progress = Number(data.progress_rate) * 100;
  const barWidth = Math.min(100, Number.isFinite(progress) ? progress : 0);

  return (
    <Card>
      <div className="mb-3 flex items-baseline justify-between">
        <h3 className="section-title !mb-0">연말정산 카드 공제 ({data.year})</h3>
        <Link href="/ledger/tax-card" className="font-medium text-primary text-[13px]">
          자세히 →
        </Link>
      </div>
      {data.total_salary == null ? (
        <p className="text-muted text-[13px]">
          총급여를 입력하면 25% 시작선 진행률을 보여줍니다.{' '}
          <Link href="/ledger/tax-card" className="font-medium text-primary">
            총급여 입력하기 →
          </Link>
        </p>
      ) : (
        <>
          <div
            className="h-2.5 overflow-hidden rounded-full bg-gray-200"
            role="progressbar"
            aria-valuenow={Math.round(barWidth)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="25% 시작선 진행률"
          >
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${barWidth}%` }}
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
            <div>
              <div className="text-muted text-[13px]">시작선 달성률</div>
              <div className="font-semibold">{progress.toFixed(1)}%</div>
            </div>
            <div>
              <div className="text-muted text-[13px]">누적 / 시작선</div>
              <div className="font-semibold">
                {formatMoney(data.eligible_total)} / {formatMoney(data.threshold)}
              </div>
            </div>
            <div>
              <div className="text-muted text-[13px]">예상 공제액</div>
              <div className="font-semibold">{formatMoney(data.expected_deduction)}</div>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
