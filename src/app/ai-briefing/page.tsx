'use client';

import { AiBriefingCard } from '@/components/dashboard/AiBriefingCard';
import { SavingsGoalCard } from '@/components/dashboard/SavingsGoalCard';
import { useDashboardQuery } from '@/components/dashboard/useDashboardQuery';
import { api } from '@/lib/api/client';
import styles from '@/app/dashboard.module.css';

const requestAiBriefing = () => api.getAiBriefing({ type: 'monthly' });

export default function AiBriefingPage() {
  const briefing = useDashboardQuery(requestAiBriefing);
  const goal = useDashboardQuery(api.getSavingsGoal);
  const coach = useDashboardQuery(api.getSavingsCoach);

  return (
    <div className={styles.dashboard}>
      <div className="page-header"><h1 className="page-title">AI 자산 브리핑</h1></div>
      <AiBriefingCard query={briefing} monthlyContent={<SavingsGoalCard query={goal} coach={coach} />} onMonthlyRefresh={async () => { await Promise.all([goal.reload(), coach.reload()]); }} />
    </div>
  );
}
