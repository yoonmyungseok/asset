import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { GeminiGenerateFn } from "@/lib/ai/gemini-client";
import { AI_REPORT_DISCLAIMER } from "@/lib/ai/schema";
import { prisma } from "@/lib/db";
import { runAiAssetReport } from "../../scripts/ai-asset-report";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

const MOCK_GEMINI_JSON = JSON.stringify({
  headline: "테스트 월간 자산 요약입니다.",
  health_signals: [{ domain: "cashflow", status: "good", summary: "정상 범위" }],
  cross_insights: ["비식별 집계 기반 교차 분석 완료"],
  cashflow_review: "현금흐름이 안정적입니다.",
  portfolio_review: "포트폴리오 특이사항이 없습니다.",
  tax_strategy: "연말정산 기준을 유지하세요.",
  action_items: [
    { priority: 1, category: "cashflow", title: "정기 예산 점검", rationale: "기준 유지" },
  ],
  disclaimer: AI_REPORT_DISCLAIMER,
});

describe("runAiAssetReport CLI integration (Phase G3-2)", () => {
  it("writes markdown report on first Gemini run and reuses SHA-256 cache on second run", async () => {
    const outDir = createTempDir("asset-ai-logs-");
    const cacheDir = createTempDir("asset-ai-cache-");
    const generateSpy = vi.fn<GeminiGenerateFn>(async () => MOCK_GEMINI_JSON);

    const first = await runAiAssetReport({
      reportType: "monthly",
      year: 2027,
      month: 1,
      provider: "auto",
      dryRun: false,
      outDir,
      cacheDir,
      db: prisma,
      asOf: new Date("2027-01-20T09:00:00+09:00"),
      geminiApiKey: "test-key",
      geminiGenerateImpl: generateSpy,
    });

    expect(first.dryRun).toBe(false);
    expect(first.source).toBe("gemini");
    expect(first.model).toBe("gemini-helium");
    expect(first.cached).toBe(false);
    expect(first.filePath).toBe(path.join(outDir, "ai-asset-report-monthly-2027-01.md"));
    expect(existsSync(first.filePath!)).toBe(true);
    expect(generateSpy).toHaveBeenCalledTimes(1);

    const savedMd = readFileSync(first.filePath!, "utf8");
    expect(savedMd).toContain("# AI 월간 통합 자산 리포트 (2027-01)");
    expect(savedMd).toContain(AI_REPORT_DISCLAIMER);

    // 동일 입력 재실행 시 캐시 적중 (Gemini 추가 호출 0회)
    const second = await runAiAssetReport({
      reportType: "monthly",
      year: 2027,
      month: 1,
      provider: "auto",
      dryRun: false,
      outDir,
      cacheDir,
      db: prisma,
      asOf: new Date("2027-01-20T09:00:00+09:00"),
      geminiApiKey: "test-key",
      geminiGenerateImpl: generateSpy,
    });

    expect(second.cached).toBe(true);
    expect(second.source).toBe("gemini");
    expect(generateSpy).toHaveBeenCalledTimes(1);
  });

  it("supports template fallback mode with zero external calls and dry-run without writing files", async () => {
    const outDir = createTempDir("asset-ai-logs-");
    const cacheDir = createTempDir("asset-ai-cache-");

    const dry = await runAiAssetReport({
      reportType: "portfolio",
      year: 2027,
      month: 1,
      dryRun: true,
      outDir,
      cacheDir,
      db: prisma,
    });
    expect(dry.dryRun).toBe(true);
    expect(dry.filePath).toBeNull();
    expect(dry.dryRunOutput?.sanitize_guard).toBe("PASSED");

    const templateRun = await runAiAssetReport({
      reportType: "portfolio",
      year: 2027,
      month: 1,
      provider: "template",
      dryRun: false,
      outDir,
      cacheDir,
      db: prisma,
    });
    expect(templateRun.source).toBe("template");
    expect(templateRun.filePath).not.toBeNull();
    expect(existsSync(templateRun.filePath!)).toBe(true);
  });
});
