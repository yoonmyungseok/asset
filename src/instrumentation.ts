export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }

  try {
    const { prisma } = await import("@/lib/db");
    const { initializeAll } = await import("@/lib/services/core");
    const { startAccountSheetsScheduler } = await import("@/lib/services/account-sheets-scheduler");
    const { warmExchangeConnections } = await import("@/lib/external/crypto-market-data");

    await initializeAll(prisma);
    startAccountSheetsScheduler();
    // 기동을 막지 않고 백그라운드에서 커넥션만 미리 맺는다.
    void warmExchangeConnections();
  } catch (error) {
    console.error("Startup hooks failed:", error);
  }
}
