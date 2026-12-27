'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Card } from '@astryxdesign/core/Card';
import type { DashboardQuery } from './useDashboardQuery';
import type { YearEndChecklist } from '@/types/api';
import { formatMoney } from '@/lib/utils/format';

function severityClass(severity: 'info' | 'warning'): string {
  return severity === 'warning' ? 'text-amber-900' : 'text-muted';
}

export function YearEndChecklistCard({ query }: { query: DashboardQuery<YearEndChecklist> }) {
  const { data, status, reload } = query;
  const [today, setToday] = useState<Date | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const updateDate = (refresh: boolean) => {
      const now = new Date();
      setToday(now);
      if (refresh) void reload();
      const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(() => updateDate(true), nextDay.getTime() - now.getTime() + 100);
    };
    updateDate(false);
    return () => clearTimeout(timer);
  }, [reload]);

  // 비시즌(1~9월)에는 홈을 차지하지 않고 숨긴다.
  if (status === 'loading' && !data) {
    return null;
  }
  if (status === 'error' || !data) {
    return null;
  }
  if (
    !today || today.getFullYear() !== data.year || today.getMonth() + 1 !== data.month ||
    today.getMonth() < 9 || !data.visible || data.items.length === 0
  ) {
    return null;
  }

  const warnings = data.items.filter((item) => item.severity === 'warning');

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="section-title !mb-0">
          연말 체크리스트 ({data.year}년 {data.month}월)
        </h3>
        <span className="text-muted text-[13px]">
          경고 {warnings.length}건 · 참고용 추정치
        </span>
      </div>
      <ul className="m-0 list-none space-y-3 p-0">
        {data.items.map((item) => (
          <li key={item.code} className="border-b border-gray-100 pb-3 last:border-0 last:pb-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="font-medium text-[13px]">
                {item.severity === 'warning' ? '⚠ ' : '· '}
                {item.title}
              </span>
              {item.remaining != null ? (
                <span className={`text-[13px] font-semibold ${severityClass(item.severity)}`}>
                  잔여 {formatMoney(item.remaining)}
                </span>
              ) : null}
            </div>
            <p className="text-muted mt-1 mb-1 text-[13px]">{item.detail}</p>
            <Link href={item.action_href} className="font-medium text-primary text-[13px]">
              확인하기 →
            </Link>
          </li>
        ))}
      </ul>
      <div className="sr-only" aria-live="polite">
        {`연말 체크리스트 ${data.items.length}건 중 경고 ${warnings.length}건`}
      </div>
    </Card>
  );
}
