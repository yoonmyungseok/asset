import { handleRouteError, jsonOk } from "@/lib/api/route-utils";
import { marketStatus } from "@/lib/services/market-status";

export async function GET() {
  try {
    return jsonOk(await marketStatus());
  } catch (error) {
    return handleRouteError(error);
  }
}
