import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";

import { PrismaClient } from "@/generated/prisma/client";
import { resolveDatabaseUrl } from "@/lib/database-path";

/**
 * 기존 Prisma 6 SQLite DB의 정수 밀리초(unixepoch-ms) DateTime 저장 형식과
 * 호환성을 유지하기 위해 PrismaBetterSqlite3 어댑터 생성을 일원화한다.
 */
export function createPrismaClient(url: string = resolveDatabaseUrl()): PrismaClient {
  const adapter = new PrismaBetterSqlite3(
    { url },
    { timestampFormat: "unixepoch-ms" },
  );

  return new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
