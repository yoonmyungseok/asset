'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from '@/lib/api/client';
import { formatMoney } from '@/lib/utils/format';
import {
  HomeIcon,
  LedgerIcon,
  DietIcon,
  InvestmentIcon,
  SettingsIcon,
  RunningIcon,
  WeightIcon,
  HealthIcon,
} from '@/components/layout/NavIcons';

interface RefreshContextType {
  refresh: () => Promise<void>;
  refreshing: boolean;
}

export const RefreshContext = createContext<RefreshContextType>({
  refresh: async () => {},
  refreshing: false,
});

export function useRefresh() {
  return useContext(RefreshContext);
}

const NAV_ITEMS = [
  { href: '/', label: '대시보드', exact: true },
  { href: '/ledger', label: '가계부' },
  { href: '/investment', label: '자산' },
  { href: '/cards', label: '카드 혜택' },
  { href: '/running', label: '러닝' },
  { href: '/weight', label: '체중' },
  { href: '/diet', label: '식단' },
  { href: '/settings', label: '설정' },
];

interface MobileNavItem {
  href: string;
  label: string;
  exact?: boolean;
  matchPrefixes?: string[];
  icon: typeof HomeIcon;
}

const MOBILE_NAV_ITEMS: MobileNavItem[] = [
  { href: '/', label: '홈', exact: true, icon: HomeIcon },
  { href: '/investment', label: '자산', matchPrefixes: ['/investment', '/cards'], icon: InvestmentIcon },
  { href: '/ledger', label: '가계부', icon: LedgerIcon },
  {
    href: '/running',
    label: '건강',
    matchPrefixes: ['/running', '/weight', '/diet', '/running-settings', '/food-settings'],
    icon: HealthIcon,
  },
  { href: '/settings', label: '설정', icon: SettingsIcon },
];

function isActive(pathname: string, href: string, exact?: boolean) {
  if (exact) return pathname === href;
  if (href === '/settings') return pathname.startsWith('/settings');
  return pathname === href || pathname.startsWith(`${href}/`);
}

function isMobileNavActive(pathname: string, item: MobileNavItem) {
  if (item.exact) return pathname === item.href;
  if (item.matchPrefixes) {
    return item.matchPrefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  }
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function getActiveNavHref(pathname: string): string | null {
  let best: (typeof NAV_ITEMS)[number] | null = null;
  for (const item of NAV_ITEMS) {
    if (!isActive(pathname, item.href, item.exact)) continue;
    if (!best || item.href.length > best.href.length) {
      best = item;
    }
  }
  return best?.href ?? null;
}

export default function AppLayout({ children, initializing }: { children: ReactNode; initializing: boolean }) {
  const pathname = usePathname();
  const [netWorth, setNetWorth] = useState<string>('—');
  const [refreshing, setRefreshing] = useState(false);

  const loadNetWorth = () => {
    api.getDashboardOverview().then((d) => setNetWorth(d.net_worth.net_worth)).catch(() => {});
  };

  useEffect(() => {
    if (!initializing) loadNetWorth();
  }, [initializing]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await api.refreshDashboard();
      loadNetWorth();
      window.dispatchEvent(new Event('dashboard-refreshed'));
    } finally {
      setRefreshing(false);
    }
  };

  const isLedger = pathname.startsWith('/ledger');

  useEffect(() => {
    // Dynamic theme color and html/body background to prevent iOS Safari top blur band
    const themeBg = isLedger ? '#121316' : '#f8fafc';
    document.documentElement.style.backgroundColor = themeBg;
    document.body.style.backgroundColor = themeBg;

    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', themeBg);
  }, [isLedger]);

  return (
    <div className={`flex min-h-screen overflow-x-hidden ${isLedger ? 'bg-[#121316]' : 'bg-[#f8fafc]'}`}>
      <aside className="fixed bottom-0 left-0 top-0 hidden w-sidebar flex-col border-r border-gray-200 bg-white px-4 py-6 lg:flex">
        <div className="mb-8 px-2 text-lg font-bold">생활·자산</div>
        <nav className="flex flex-1 flex-col gap-1">
          {NAV_ITEMS.map((item) => {
            const active = getActiveNavHref(pathname) === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`rounded-lg px-3 py-2.5 font-medium transition-colors ${
                  active
                    ? 'bg-blue-50 text-primary'
                    : 'text-gray-500 hover:bg-gray-50 hover:text-gray-900'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-4 border-t border-gray-200 pt-4">
          <div className="text-xs text-gray-500">순자산</div>
          <div className="mt-1 text-lg font-bold">{formatMoney(netWorth)}</div>
        </div>
      </aside>

      <nav className="mobile-nav lg:hidden">
        {!isLedger && (
          <div className="mobile-net-worth">
            <span className="mobile-net-worth-label">순자산</span>
            <span className="mobile-net-worth-value">{formatMoney(netWorth)}</span>
          </div>
        )}
        <div className="mobile-nav-items">
          {MOBILE_NAV_ITEMS.map((item) => {
            const active = isMobileNavActive(pathname, item);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`mobile-nav-item${active ? ' active' : ''}`}
                aria-current={active ? 'page' : undefined}
              >
                <div className="mobile-nav-icon-wrap">
                  <Icon active={active} />
                </div>
                <span className="mobile-nav-label">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      <main
        className={`ml-0 min-h-screen flex-1 min-w-0 max-w-full lg:ml-sidebar ${
          isLedger
            ? 'bg-[#121316] p-0 text-[#e5e7eb] overflow-x-hidden'
            : 'bg-[#f8fafc] text-[#0f172a] p-4 pb-[calc(7.2rem+max(12px,env(safe-area-inset-bottom,0px)))] lg:p-6 lg:pb-6'
        }`}
      >
        <RefreshContext.Provider value={{ refresh: handleRefresh, refreshing }}>
          {children}
        </RefreshContext.Provider>
      </main>
    </div>
  );
}

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  const { refresh, refreshing } = useRefresh();
  return (
    <div className="page-header">
      <h1 className="page-title">{title}</h1>
      <div className="page-actions">
        {actions}
        <button className="btn btn-secondary" onClick={refresh} disabled={refreshing}>
          {refreshing ? '갱신 중...' : '새로고침 ↻'}
        </button>
      </div>
    </div>
  );
}
