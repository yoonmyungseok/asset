import type { NextRequest } from "next/server";

import { handleRouteError, jsonOk, formatDateOnly } from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { parseQueryDateBound } from "@/lib/sqlite-date-filter";
import { toDecimal } from "@/lib/decimal";
import { saveDailySnapshot } from "@/lib/services/core";
import { includesSnapshotDay, listDailySnapshots } from "@/lib/services/snapshot-history";
import { getKstDayKey } from "@/lib/utils/kst-date";

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const asOf = new Date();
    const todayKey = getKstDayKey(asOf);
    const toBound = parseQueryDateBound(params.get("to_date")?.trim() || formatDateOnly(todayKey), "end");
    let fromBound = parseQueryDateBound(params.get("from_date"), "start");
    if (!fromBound && params.get("range") !== "all") {
      const start = toBound ? new Date(toBound) : new Date(todayKey);
      start.setUTCDate(start.getUTCDate() - 30);
      fromBound = parseQueryDateBound(formatDateOnly(start), "start");
    }

    // 조회 종료일은 저장 일자가 아니다. 조회 범위 안에 있을 때만 오늘 값을 갱신한다.
    if (includesSnapshotDay(todayKey, fromBound, toBound)) {
      await saveDailySnapshot(prisma, asOf);
    }
    const rows = await listDailySnapshots(prisma, fromBound, toBound);

    return jsonOk({
      data: rows.map((row) => ({
        date: row.snapshot_date,
        total_assets: toDecimal(row.total_assets),
        total_liabilities: toDecimal(row.total_liabilities),
        net_worth: toDecimal(row.net_worth),
      })),
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
