import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { resolveDatabaseFilePath, resolveDatabaseUrl } from "@/lib/database-path";

describe("database-path", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    delete process.env.DATABASE_URL;
  });

  afterEach(() => {
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it("DATABASE_URL이 없으면 cwd 기준 data/asset.db 경로를 반환한다", () => {
    expect(resolveDatabaseFilePath()).toBe(path.join(process.cwd(), "data", "asset.db"));
  });

  it("DATABASE_URL이 file:로 시작하지 않으면 기본 경로를 반환한다", () => {
    process.env.DATABASE_URL = "sqlite://ignored.db";
    expect(resolveDatabaseFilePath()).toBe(path.join(process.cwd(), "data", "asset.db"));
  });

  it("절대경로 file: URL은 그대로 반환한다", () => {
    const absPath = path.resolve(path.sep, "tmp", "custom-asset.db");
    process.env.DATABASE_URL = `file:${absPath}`;
    expect(resolveDatabaseFilePath()).toBe(absPath);
  });

  it("./로 시작하는 상대경로는 cwd 기준 절대경로로 해석한다", () => {
    process.env.DATABASE_URL = "file:./data/test.db";
    expect(resolveDatabaseFilePath()).toBe(path.resolve(process.cwd(), "./data/test.db"));
  });

  it("../로 시작하는 상대경로는 cwd 기준 절대경로로 해석한다", () => {
    process.env.DATABASE_URL = "file:../shared/asset.db";
    expect(resolveDatabaseFilePath()).toBe(path.resolve(process.cwd(), "../shared/asset.db"));
  });

  it("그 외 file: 값은 접두사만 제거하고 반환한다", () => {
    process.env.DATABASE_URL = "file:memory";
    expect(resolveDatabaseFilePath()).toBe("memory");
  });

  it("resolveDatabaseUrl은 file: 접두사가 붙은 정규화 경로를 반환한다", () => {
    process.env.DATABASE_URL = "file:./data/test.db";
    const expectedPath = path.resolve(process.cwd(), "./data/test.db");
    expect(resolveDatabaseUrl()).toBe(`file:${expectedPath}`);
  });
});
