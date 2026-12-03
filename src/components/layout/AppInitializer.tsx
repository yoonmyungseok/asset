'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { DashboardLoading } from '@/components/dashboard/DashboardLoadState';
import AppLayout from './AppLayout';
import { api } from '@/lib/api/client';

export default function AppInitializer({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    api.health()
      .then(() => api.getAccountTypes())
      .then((types) => {
        if (types.length === 0) return api.initialize();
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  if (!ready && pathname !== '/') return <div className="loading pt-[100px]">앱 초기화 중...</div>;

  // 대시보드는 초기화 단계부터 같은 앱 틀과 자리표시자를 사용한다.
  return (
    <AppLayout initializing={!ready}>
      {ready ? children : <DashboardLoading message="앱 초기화 중…" />}
    </AppLayout>
  );
}
