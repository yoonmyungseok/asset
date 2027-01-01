import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { writeCachedAiReport } from "@/lib/ai/cache";
import { AI_REPORT_DISCLAIMER } from "@/lib/ai/schema";
import type { AiBriefingResponse } from "@/types/api";
import { apiClient } from "../helpers/api-client";

let tempCacheDir: string;
let prevCacheDirEnv: string | undefined;

beforeEach(() => {
  tempCacheDir = mkdtempSync(path.join(os.tmpdir(), "asset-ai-briefing-api-"));
  prevCacheDirEnv = process.env.AI_CACHE_DIR;
  process.env.AI_CACHE_DIR = tempCacheDir;
});

afterEach(() => {
  if (prevCacheDirEnv === undefined) {
    delete process.env.AI_CACHE_DIR;
  } else {
    process.env.AI_CACHE_DIR = prevCacheDirEnv;
  }
  rmSync(tempCacheDir, { recursive: true, force: true });
});

describe("AI briefing API (Phase G4-2)", () => {
  it("GET returns empty report when cache is absent (zero external calls)", async () => {
    const res = await apiClient.get("/api/v1/ai/briefing?type=monthly&year=2027&month=1");
    expect(res.status).toBe(200);
    const data = await res.json<AiBriefingResponse>();
    expect(data.cached).toBe(false);
    expect(data.period_key).toBe("2027-01");
    expect(data.report).toBeNull();
    expect(data.source).toBeNull();
  });

  it("GET returns cached report when cache file exists", async () => {
    writeCachedAiReport(
      {
        schema_version: "1.0",
        report_type: "monthly",
        period_key: "2027-01",
        input_hash: "a".repeat(64),
        source: "gemini",
        model: "gemini-3.8-flash",
        attempted_models: ["gemini:gemini-3.8-flash"],
        created_at: "2027-01-20T09:00:00.000Z",
        report: {
          headline: "캐시된 월간 브리핑 헤드라인",
          health_signals: [{ domain: "cashflow", status: "good", summary: "안정적" }],
          cross_insights: ["비식별 교차 인사이트"],
          cashflow_review: "현금흐름 양호",
          portfolio_review: "포트폴리오 균형",
          tax_strategy: "절세 진행 중",
          action_items: [
            { priority: 1, category: "tax", title: "공제 태그 점검", rationale: "미분류 0건" },
          ],
          disclaimer: AI_REPORT_DISCLAIMER,
        },
      },
      tempCacheDir,
    );

    const res = await apiClient.get("/api/v1/ai/briefing?type=monthly&year=2027&month=1");
    expect(res.status).toBe(200);
    const data = await res.json<AiBriefingResponse>();
    expect(data.cached).toBe(true);
    expect(data.source).toBe("gemini");
    expect(data.model).toBe("gemini-3.8-flash");
    expect(data.report?.headline).toBe("캐시된 월간 브리핑 헤드라인");
  });

  it("POST generates deterministic template briefing when provider=template and rejects invalid query", async () => {
    const postRes = await apiClient.post("/api/v1/ai/briefing", {
      json: { type: "monthly", year: 2027, month: 1, provider: "template" },
    });
    expect(postRes.status).toBe(200);
    const data = await postRes.json<AiBriefingResponse>();
    expect(data.source).toBe("template");
    expect(data.report?.disclaimer).toBe(AI_REPORT_DISCLAIMER);

    const badGet = await apiClient.get("/api/v1/ai/briefing?type=invalid");
    expect(badGet.status).toBe(422);
  });
});
