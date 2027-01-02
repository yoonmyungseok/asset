import { handleRouteError, jsonOk } from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { createSavingsCoachReview, getSavingsCoach } from "@/lib/services/savings-coach";

export async function GET() {
  try {
    return jsonOk(await prisma.$transaction((tx) => getSavingsCoach(tx)), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return handleRouteError(error); }
}

export async function POST() {
  try {
    await createSavingsCoachReview(prisma);
    return new Response(null, { status: 204 });
  } catch (error) { return handleRouteError(error); }
}
