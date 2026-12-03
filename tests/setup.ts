import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeEach } from "vitest";

import {
  resetTestDatabase,
  setTestDbPath,
  teardownTestDatabase,
} from "./helpers/test-db";

function createTestDatabaseFile(): string {
  const testDbDir = fs.mkdtempSync(path.join(os.tmpdir(), "asset-test-"));
  const testDbPath = path.join(testDbDir, "test.db");

  try {
    const migrationDir = path.resolve("prisma/migrations");
    const migrations = fs.readdirSync(migrationDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    // 테스트 파일마다 별도 SQLite DB에 저장소의 마이그레이션 SQL을 순서대로 적용한다.
    const database = new Database(testDbPath);
    try {
      for (const migration of migrations) {
        const sql = fs.readFileSync(path.join(migrationDir, migration, "migration.sql"), "utf8");
        database.exec(sql);
      }
    } finally {
      database.close();
    }

    process.env.DATABASE_URL = `file:${testDbPath}`;
    setTestDbPath(testDbPath);
    return testDbDir;
  } catch (error) {
    fs.rmSync(testDbDir, { recursive: true, force: true });
    throw error;
  }
}

const testDbDir = createTestDatabaseFile();

beforeEach(async () => {
  await resetTestDatabase();
});

afterAll(async () => {
  try {
    await teardownTestDatabase();
  } finally {
    fs.rmSync(testDbDir, { recursive: true, force: true });
  }
});
