import { handleRouteError, jsonOk } from "@/lib/api/route-utils";
import { saveDailySnapshot } from "@/lib/services/core";
import { prisma } from "@/lib/db";
import { refreshPrices } from "@/lib/services/holdings";

export async function POST() {
  try {
    const prices = await refreshPrices();
    const today = new Date();
    await saveDailySnapshot(prisma, today);

    return jsonOk({
      prices_updated: prices.updated,
      recurring_generated: 0,
      snapshot_saved: true,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
