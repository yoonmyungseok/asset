import type { Prisma } from "@/generated/prisma/client";
import { applySqliteDateRange } from "@/lib/sqlite-date-filter";

export async function listDailySnapshots(db: Prisma.TransactionClient, from?: string, to?: string) {
  const where = await applySqliteDateRange({}, "daily_snapshots", from, to, db);
  const rows = await db.dailySnapshot.findMany({ where });
  // SQLite는 정수와 문자열을 서로 다른 그룹으로 정렬하므로 변환된 날짜로 비교한다.
  return rows.sort((a, b) => a.snapshot_date.getTime() - b.snapshot_date.getTime() || a.id - b.id);
}

export function includesSnapshotDay(dayKey: Date, from?: string, to?: string): boolean {
  const label = dayKey.toISOString();
  return (!from || from <= label) && (!to || label <= to);
}
