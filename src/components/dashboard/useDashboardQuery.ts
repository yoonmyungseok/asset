'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type QueryState<T> = {
  data: T | null;
  status: 'loading' | 'success' | 'error';
};

export type DashboardQuery<T> = QueryState<T> & { reload: () => Promise<void> };

export function useDashboardQuery<T>(request: () => Promise<T>): DashboardQuery<T> {
  const [state, setState] = useState<QueryState<T>>({ data: null, status: 'loading' });
  const version = useRef(0);

  const reload = useCallback(async () => {
    // 기간 변경이나 재조회 뒤늦게 도착한 기존 응답은 화면에 반영하지 않는다.
    const current = ++version.current;
    setState((previous) => ({ ...previous, status: 'loading' }));
    try {
      const data = await request();
      if (version.current === current) setState({ data, status: 'success' });
    } catch {
      if (version.current === current) setState((previous) => ({ ...previous, status: 'error' }));
    }
  }, [request]);

  useEffect(() => {
    // 초기 조회와 외부 새로고침은 같은 요청 경로를 사용한다.
    const handler = () => { void reload(); };
    let mounted = true;
    queueMicrotask(() => { if (mounted) handler(); });
    window.addEventListener('dashboard-refreshed', handler);
    return () => {
      mounted = false;
      version.current += 1;
      window.removeEventListener('dashboard-refreshed', handler);
    };
  }, [reload]);

  return { ...state, reload };
}
