import { handleRouteError, jsonOk, parseJsonBody } from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { getSavingsGoal, saveSavingsGoal } from "@/lib/services/savings-goal";
import { savingsGoalSchema } from "@/lib/validations/savings-goal";

export async function GET() {
  try {
    return jsonOk(await prisma.$transaction((tx) => getSavingsGoal(tx)), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function PUT(request: Request) {
  try {
    const settings = parseJsonBody(savingsGoalSchema, await request.json().catch(() => null));
    await saveSavingsGoal(prisma, settings);
    return new Response(null, { status: 204 });
  } catch (error) {
    return handleRouteError(error);
  }
}
