import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  computePayloadHash,
  readCachedAiReport,
  readPreviousCachedAiReport,
  resolveAiCacheFilePath,
  writeCachedAiReport,
  type CachedAiReportEntry,
} from "@/lib/ai/cache";
import { AI_REPORT_DISCLAIMER } from "@/lib/ai/schema";

const tempDirs: string[] = [];

function createTempCacheDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "asset-ai-cache-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

function buildSampleEntry(inputHash: string): CachedAiReportEntry {
  return {
    schema_version: "1.0",
    report_type: "monthly",
    period_key: "2027-01",
    input_hash: inputHash,
    source: "gemini",
    model: "gemini-helium",
    attempted_models: ["gemini:gemini-helium"],
    created_at: "2027-01-01T09:00:00.000Z",
    report: {
      headline: "요약 헤드라인",
      health_signals: [{ domain: "cashflow", status: "good", summary: "흑자" }],
      cross_insights: ["교차 인사이트"],
      cashflow_review: "현금흐름 양호",
      portfolio_review: "포트폴리오 균형",
      tax_strategy: "절세 진행 중",
      action_items: [
        { priority: 1, category: "tax", title: "태그 점검", rationale: "미분류 0건 유지" },
      ],
      disclaimer: AI_REPORT_DISCLAIMER,
    },
  };
}

describe("ai/cache (Phase G2-3)", () => {
  it("computes deterministic SHA-256 hash independent of object key order", () => {
    const h1 = computePayloadHash({ b: 2, a: { y: "Y", x: "X" } });
    const h2 = computePayloadHash({ a: { x: "X", y: "Y" }, b: 2 });
    const h3 = computePayloadHash({ a: { x: "X", y: "Z" }, b: 2 });

    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toHaveLength(64);
  });

  it("writes and reads cache entry when input_hash matches, and misses when hash differs", () => {
    const cacheDir = createTempCacheDir();
    const hash = computePayloadHash({ net_worth: "100000000" });
    const entry = buildSampleEntry(hash);

    const savedPath = writeCachedAiReport(entry, cacheDir);
    expect(savedPath).toBe(resolveAiCacheFilePath("monthly", "2027-01", cacheDir));

    const hit = readCachedAiReport({
      reportType: "monthly",
      periodKey: "2027-01",
      expectedInputHash: hash,
      cacheDir,
    });
    expect(hit).not.toBeNull();
    expect(hit?.model).toBe("gemini-helium");

    const miss = readCachedAiReport({
      reportType: "monthly",
      periodKey: "2027-01",
      expectedInputHash: "different-hash",
      cacheDir,
    });
    expect(miss).toBeNull();
  });

  it("returns null safely when cache file is missing or corrupted", () => {
    const cacheDir = createTempCacheDir();
    expect(
      readCachedAiReport({ reportType: "monthly", periodKey: "2027-01", cacheDir }),
    ).toBeNull();

    const filePath = resolveAiCacheFilePath("monthly", "2027-01", cacheDir);
    writeFileSync(filePath, "{corrupted-json", "utf8");
    expect(
      readCachedAiReport({ reportType: "monthly", periodKey: "2027-01", cacheDir }),
    ).toBeNull();
  });

  it("reads previous monthly and weekly cached reports cleanly (Phase G5-2)", () => {
    const cacheDir = createTempCacheDir();
    const hash = computePayloadHash({ net_worth: "95000000" });

    // 월간: 2027-01 요청 시 연도 경계를 넘어 2026-12 조회
    writeCachedAiReport(
      {
        ...buildSampleEntry(hash),
        report_type: "monthly",
        period_key: "2026-12",
      },
      cacheDir,
    );
    const prevMonthly = readPreviousCachedAiReport({
      reportType: "monthly",
      year: 2027,
      month: 1,
      asOfDate: "2027-01-20",
      cacheDir,
    });
    expect(prevMonthly?.period_key).toBe("2026-12");

    // 주간: 기준일 이전 최신 유효 파일 선택 (미래 날짜·손상 파일 무시)
    writeCachedAiReport(
      {
        ...buildSampleEntry(hash),
        report_type: "weekly",
        period_key: "2027-01-05",
      },
      cacheDir,
    );
    writeCachedAiReport(
      {
        ...buildSampleEntry(hash),
        report_type: "weekly",
        period_key: "2027-01-12",
      },
      cacheDir,
    );
    writeCachedAiReport(
      {
        ...buildSampleEntry(hash),
        report_type: "weekly",
        period_key: "2027-01-26",
      },
      cacheDir,
    );
    writeFileSync(resolveAiCacheFilePath("weekly", "2027-01-18", cacheDir), "{bad-json", "utf8");

    const prevWeekly = readPreviousCachedAiReport({
      reportType: "weekly",
      year: 2027,
      month: 1,
      asOfDate: "2027-01-19",
      cacheDir,
    });
    expect(prevWeekly?.period_key).toBe("2027-01-12");
  });
});
