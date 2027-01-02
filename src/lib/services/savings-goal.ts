import Decimal from "decimal.js";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { toDecimal } from "@/lib/decimal";
import { ServiceError } from "@/lib/service-error";
import { applySqliteDateRange, monthSqliteDateBounds } from "@/lib/sqlite-date-filter";
import { getKstDateString } from "@/lib/utils/kst-date";
import type { SavingsGoalPurpose, SavingsGoalResponse, SavingsGoalSettings } from "@/types/api";
import { getAccountTotalValue } from "./core";

type DbClient = Prisma.TransactionClient;

const GOAL_ID = 1;

function monthIndex(month: string) {
  const [year, number] = month.split("-").map(Number);
  return year * 12 + number - 1;
}

function monthKey(index: number) {
  const year = Math.floor(index / 12);
  return `${year}-${String(index % 12 + 1).padStart(2, "0")}`;
}

async function getMonthlyPace(db: DbClient, accountIds: number[], currentMonth: number) {
  const months = [currentMonth - 3, currentMonth - 2, currentMonth - 1].map(monthKey);
  const [firstYear, firstMonth] = months[0].split("-").map(Number);
  const [lastYear, lastMonth] = months[2].split("-").map(Number);
  const { from } = monthSqliteDateBounds(firstYear, firstMonth);
  const { to } = monthSqliteDateBounds(lastYear, lastMonth);
  const transfers = await db.ledgerTransaction.findMany({
    where: await applySqliteDateRange({
      type: "transfer",
      OR: [
        { account_id: { in: accountIds }, to_account_id: { notIn: accountIds } },
        { to_account_id: { in: accountIds }, account_id: { notIn: accountIds } },
      ],
    }, "ledger_transactions", from, to, db),
    select: { transaction_date: true, amount: true, account_id: true, to_account_id: true },
  });

  const observedMonths = new Set<string>();
  const selected = new Set(accountIds);
  const monthly = new Map(months.map((month) => [month, new Decimal(0)]));
  const inflows = new Map<string, Map<string, Decimal>>();
  for (const transfer of transfers) {
    const month = transfer.transaction_date.toISOString().slice(0, 7);
    const amount = toDecimal(transfer.amount);
    if (!monthly.has(month) || !amount.gt(0)) continue;
    observedMonths.add(month);
    if (transfer.account_id !== null && selected.has(transfer.account_id)) {
      monthly.set(month, monthly.get(month)!.minus(amount));
      continue;
    }
    const pair = `${transfer.account_id}:${transfer.to_account_id}`;
    const byMonth = inflows.get(pair) ?? new Map<string, Decimal>();
    byMonth.set(month, (byMonth.get(month) ?? new Decimal(0)).plus(amount));
    inflows.set(pair, byMonth);
  }

  // 기록이 없는 월을 0원으로 가정하지 않는다. 한 달에만 나타난 입금 경로도 반복 적립에서 제외한다.
  if (observedMonths.size < months.length) return null;
  for (const byMonth of inflows.values()) {
    if (byMonth.size < 2) continue;
    for (const [month, amount] of byMonth) {
      monthly.set(month, monthly.get(month)!.plus(amount));
    }
  }

  return [...monthly.values()].sort((a, b) => a.comparedTo(b))[1].floor();
}

export async function getSavingsGoal(db: DbClient, now = new Date()): Promise<SavingsGoalResponse> {
  const asOfDate = getKstDateString(now);
  const [row, accounts] = await Promise.all([
    db.savingsGoal.findUnique({ where: { id: GOAL_ID } }),
    db.account.findMany({
      where: { is_active: true },
      include: { account_type: true },
      orderBy: [{ account_type: { sort_order: "asc" } }, { id: "asc" }],
    }),
  ]);
  const availableAccounts = accounts.map((account) => ({
    id: account.id, name: account.name, type_name: account.account_type.name,
  }));
  const response: SavingsGoalResponse = {
    as_of_date: asOfDate,
    accounts: availableAccounts,
    goal: null,
    unavailable_account_ids: [],
    progress: null,
  };
  if (!row) return response;

  const accountIds = row.account_ids as number[];
  const selected = accounts.filter((account) => accountIds.includes(account.id));
  const selectedIds = new Set(selected.map((account) => account.id));
  response.goal = {
    target_amount: toDecimal(row.target_amount).toFixed(0),
    target_month: row.target_month,
    account_ids: accountIds,
    ...(row.purpose ? { purpose: row.purpose as SavingsGoalPurpose } : {}),
  };
  response.unavailable_account_ids = accountIds.filter((id) => !selectedIds.has(id));
  if (response.unavailable_account_ids.length > 0) return response;

  const currentMonth = monthIndex(asOfDate.slice(0, 7));
  const monthsLeft = monthIndex(row.target_month) - currentMonth;
  const target = toDecimal(row.target_amount);
  const values = await Promise.all(selected.map((account) => getAccountTotalValue(db, account)));
  const current = values.reduce((total, value) => total.plus(value), new Decimal(0)).floor();
  const remaining = Decimal.max(0, target.minus(current));
  const progress: NonNullable<SavingsGoalResponse["progress"]> = {
    current_amount: current.toFixed(0),
    remaining_amount: remaining.toFixed(0),
    progress_percent: Decimal.max(0, current).div(target).times(100).toDecimalPlaces(1, Decimal.ROUND_DOWN).toNumber(),
    required_monthly_amount: monthsLeft > 0 ? remaining.div(monthsLeft).ceil().toFixed(0) : null,
    monthly_pace: null,
    estimated_month: null,
    forecast: "reached",
  };
  response.progress = progress;
  if (remaining.isZero()) return response;

  const pace = await getMonthlyPace(db, accountIds, currentMonth);
  if (pace === null) {
    progress.forecast = "insufficient_history";
    return response;
  }
  progress.monthly_pace = pace.toFixed(0);
  if (!pace.gt(0)) {
    progress.forecast = "non_positive_pace";
    return response;
  }
  const estimated = remaining.div(pace).ceil().plus(currentMonth);
  if (estimated.gt(monthIndex("9999-12"))) {
    progress.forecast = "out_of_range";
    return response;
  }

  progress.estimated_month = monthKey(estimated.toNumber());
  progress.forecast = "estimated";
  return response;
}

export async function saveSavingsGoal(db: PrismaClient, settings: SavingsGoalSettings, now = new Date()) {
  if (settings.target_month < getKstDateString(now).slice(0, 7)) {
    throw new ServiceError(422, "목표월은 이번 달 이후로 선택해 주세요.");
  }

  await db.$transaction(async (tx) => {
    const activeCount = await tx.account.count({
      where: { id: { in: settings.account_ids }, is_active: true },
    });
    if (activeCount !== settings.account_ids.length) {
      throw new ServiceError(422, "포함 계좌에 찾을 수 없거나 비활성화된 계좌가 있습니다.");
    }
    const previous = await tx.savingsGoal.findUnique({ where: { id: GOAL_ID } });
    const oldIds = (previous?.account_ids as number[] | undefined) ?? [];
    const accountChanged = oldIds.length !== settings.account_ids.length || oldIds.some((id) => !settings.account_ids.includes(id));
    const data = {
      target_amount: settings.target_amount,
      target_month: settings.target_month,
      account_ids: settings.account_ids,
      purpose: settings.purpose ?? null,
    };
    await tx.savingsGoal.upsert({
      where: { id: GOAL_ID },
      create: { id: GOAL_ID, ...data },
      update: { ...data, ...(accountChanged ? { account_revision: { increment: 1 } } : {}) },
    });
  });
}
