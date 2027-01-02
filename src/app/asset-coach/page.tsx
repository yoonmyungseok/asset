'use client';

import { SavingsCoachAdviceSection } from '@/components/dashboard/SavingsCoachAdviceSection';
import { SavingsGoalCard } from '@/components/dashboard/SavingsGoalCard';
import { useDashboardQuery } from '@/components/dashboard/useDashboardQuery';
import { api } from '@/lib/api/client';
import styles from '@/app/dashboard.module.css';

export default function AssetCoachPage() {
  const goal = useDashboardQuery(api.getSavingsGoal);
  const coach = useDashboardQuery(api.getSavingsCoach);
  const advice = useDashboardQuery(api.getSavingsCoachAdvice);

  return (
    <div className={styles.dashboard}>
      <div className="page-header">
        <h1 className="page-title">목표 코치</h1>
        <button type="button" className="btn btn-secondary min-h-11" onClick={() => { void Promise.all([goal.reload(), coach.reload(), advice.reload()]); }}>새로고침 ↻</button>
      </div>
      <SavingsGoalCard query={goal} coach={coach} />
      <SavingsCoachAdviceSection goalQuery={goal} adviceQuery={advice} />
    </div>
  );
}
