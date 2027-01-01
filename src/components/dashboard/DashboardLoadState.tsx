'use client';

import { Button } from '@astryxdesign/core/Button';
import styles from '@/app/dashboard.module.css';

export function DashboardQueryError({ message, onRetry, retryClassName }: { message: string; onRetry: () => void; retryClassName?: string }) {
  return (
    <div className="space-y-2">
      <p role="alert" className="text-danger text-sm">{message}</p>
      <Button label="다시 시도" variant="secondary" size="sm" onClick={onRetry} className={retryClassName} />
    </div>
  );
}

export function DashboardPlaceholder({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`${styles.placeholder} ${className}`} />;
}

export function DashboardLoading({ message = '대시보드 데이터를 불러오는 중…' }: { message?: string }) {
  return (
    <div className={styles.dashboard}>
      <p role="status" className="sr-only">{message}</p>
      {/* 실제 대시보드와 같은 그리드 구조를 사용해 카드가 나타날 자리를 확보한다. */}
      <div aria-hidden="true">
        <div className="page-header">
          <DashboardPlaceholder className="h-7 w-36 lg:h-8" />
          <DashboardPlaceholder className="h-9 w-28" />
        </div>
        <DashboardPlaceholder className="mb-4 h-5 w-44" />
        <div className={styles.sections}>
          <div className={styles.assetRow}>
            <div className="card space-y-4">
              <DashboardPlaceholder className="h-5 w-24" />
              <DashboardPlaceholder className="h-10 w-2/3" />
              <DashboardPlaceholder className="h-16 w-full" />
              <DashboardPlaceholder className="chart-container" />
            </div>
            <div className="card space-y-4">
              <DashboardPlaceholder className="h-5 w-24" />
              <DashboardPlaceholder className="mx-auto aspect-square w-full max-w-60 !rounded-full" />
              <DashboardPlaceholder className="h-28" />
            </div>
          </div>
          <div className={styles.activityRow}>
            <div className="card space-y-4">
              <DashboardPlaceholder className="h-5 w-32" />
              <DashboardPlaceholder className="h-28" />
              <DashboardPlaceholder className="chart-container" />
            </div>
            <div className="card space-y-4">
              <DashboardPlaceholder className="h-5 w-24" />
              <DashboardPlaceholder className="h-40" />
            </div>
          </div>
          <div className="card space-y-4">
            <DashboardPlaceholder className="h-5 w-24" />
            <DashboardPlaceholder className="h-24" />
          </div>
          <div className="card space-y-4">
            <DashboardPlaceholder className="h-5 w-24" />
            <DashboardPlaceholder className="h-10" />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <DashboardPlaceholder className="h-28" />
            <DashboardPlaceholder className="h-28" />
            <DashboardPlaceholder className="h-28" />
          </div>
        </div>
      </div>
    </div>
  );
}
