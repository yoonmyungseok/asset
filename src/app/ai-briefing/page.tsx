'use client';

import { AiBriefingCard } from '@/components/dashboard/AiBriefingCard';
import { useDashboardQuery } from '@/components/dashboard/useDashboardQuery';
import { PageHeader } from '@/components/layout/AppLayout';
import { api } from '@/lib/api/client';
import styles from '@/app/dashboard.module.css';

const requestAiBriefing = () => api.getAiBriefing({ type: 'monthly' });

export default function AiBriefingPage() {
  const briefing = useDashboardQuery(requestAiBriefing);

  return (
    <div className={styles.dashboard}>
      <PageHeader title="AI 자산 브리핑" />
      <AiBriefingCard query={briefing} />
    </div>
  );
}
