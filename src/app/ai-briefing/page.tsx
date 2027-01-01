'use client';

import { AiBriefingCard } from '@/components/dashboard/AiBriefingCard';
import { useDashboardQuery } from '@/components/dashboard/useDashboardQuery';
import { api } from '@/lib/api/client';
import styles from '@/app/dashboard.module.css';

const requestAiBriefing = () => api.getAiBriefing({ type: 'monthly' });

export default function AiBriefingPage() {
  const briefing = useDashboardQuery(requestAiBriefing);

  return (
    <div className={styles.dashboard}>
      <div className="page-header"><h1 className="page-title">AI 자산 브리핑</h1></div>
      <div className="max-w-4xl">
        <AiBriefingCard query={briefing} />
      </div>
    </div>
  );
}
