import Decimal from "decimal.js";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { toDecimal } from "@/lib/decimal";
import { ServiceError } from "@/lib/service-error";
import { getMonthlyBudgetPerformanceByBasis } from "@/lib/services/budgets";
import { applySqliteDateRange, monthSqliteDateBounds } from "@/lib/sqlite-date-filter";
import { getKstDateString } from "@/lib/utils/kst-date";

type Db = Prisma.TransactionClient;
type Action = { category: string; spent: string; budget: string; overrun: string };

function shiftMonth(month: string, offset: number) {
  const [year, value] = month.split("-").map(Number);
  return new Date(Date.UTC(year, value - 1 + offset, 1)).toISOString().slice(0, 7);
}

/** 목표 계좌 경계를 넘는 이체만 합산한다. 기록이 없는 달은 확인 불가로 둔다. */
async function netTransfers(db: Db, ids: number[], month: string) {
  const [year, number] = month.split("-").map(Number);
  const { from, to } = monthSqliteDateBounds(year, number);
  const rows = await db.ledgerTransaction.findMany({
    where: await applySqliteDateRange({ type: "transfer", OR: [
      { account_id: { in: ids }, to_account_id: { notIn: ids } },
      { to_account_id: { in: ids }, account_id: { notIn: ids } },
    ] }, "ledger_transactions", from, to, db),
    select: { account_id: true, amount: true },
  });
  if (!rows.length) return null;
  const selected = new Set(ids);
  return rows.reduce((total, row) => selected.has(row.account_id!)
    ? total.minus(toDecimal(row.amount)) : total.plus(toDecimal(row.amount)), new Decimal(0)).toFixed(0);
}

export async function createSavingsCoachReview(db: PrismaClient, now = new Date()) {
  const month = getKstDateString(now).slice(0, 7);
  const actionMonth = shiftMonth(month, 1);
  const baselineMonth = shiftMonth(month, -1);
  return db.$transaction(async (tx) => {
    const goal = await tx.savingsGoal.findUnique({ where: { id: 1 } });
    if (!goal) throw new ServiceError(422, "먼저 모으기 목표를 설정해 주세요.");
    const ids = goal.account_ids as number[];
    if (await tx.account.count({ where: { id: { in: ids }, is_active: true } }) !== ids.length) {
      throw new ServiceError(422, "목표에 포함된 계좌를 다시 확인해 주세요.");
    }
    const key = { action_month: actionMonth, account_revision: goal.account_revision };
    const existing = await tx.savingsCoachReview.findUnique({ where: { action_month_account_revision: key } });
    if (existing) return existing;
    const [year, number] = baselineMonth.split("-").map(Number);
    const [budget, baseline] = await Promise.all([
      getMonthlyBudgetPerformanceByBasis(tx, year, number, "net"),
      netTransfers(tx, ids, baselineMonth),
    ]);
    const actions: Action[] = budget.items.filter((item) => item.is_overrun).slice(0, 2).map((item) => ({
      category: item.category_name, spent: item.spent.toFixed(0), budget: item.budget.toFixed(0), overrun: item.overrun.toFixed(0),
    }));
    if (!actions.length) throw new ServiceError(422, "지난달 실소비가 예산을 초과한 항목이 없어 구체적인 행동을 제안할 근거가 부족합니다.");
    const data = { account_revision: goal.account_revision, account_ids: ids, baseline_month: baselineMonth, baseline_amount: baseline, actions };
    return tx.savingsCoachReview.upsert({ where: { action_month_account_revision: key }, create: { action_month: actionMonth, ...data }, update: {} });
  });
}

export async function getSavingsCoach(db: Db, now = new Date()) {
  const current = getKstDateString(now).slice(0, 7);
  const goal = await db.savingsGoal.findUnique({ where: { id: 1 } });
  if (!goal) return { proposal: null, current_proposal: null, comparison: null };
  const proposal = await db.savingsCoachReview.findFirst({ where: { action_month: { gte: current }, account_revision: goal.account_revision }, orderBy: { action_month: "desc" } });
  const currentProposal = await db.savingsCoachReview.findFirst({ where: { action_month: current, account_revision: goal.account_revision } });
  const current_proposal = currentProposal?.id === proposal?.id ? null : currentProposal;
  const previous = await db.savingsCoachReview.findFirst({ where: { action_month: { lt: current } }, orderBy: [{ action_month: "desc" }, { id: "desc" }] });
  if (!previous) return { proposal, current_proposal, comparison: null };
  const ids = previous.account_ids as number[];
  const activeCount = await db.account.count({ where: { id: { in: ids }, is_active: true } });
  if (previous.account_revision !== goal.account_revision || activeCount !== ids.length) return { proposal, current_proposal, comparison: { month: previous.action_month, actions: previous.actions, status: "accounts_changed", baseline: previous.baseline_amount, actual: null, difference: null } };
  const actual = await netTransfers(db, previous.account_ids as number[], previous.action_month);
  const difference = actual !== null && previous.baseline_amount !== null ? new Decimal(actual).minus(previous.baseline_amount).toFixed(0) : null;
  return { proposal, current_proposal, comparison: { month: previous.action_month, actions: previous.actions, baseline_month: previous.baseline_month, baseline: previous.baseline_amount, actual, difference, status: difference === null ? "insufficient_data" : "compared" } };
}
