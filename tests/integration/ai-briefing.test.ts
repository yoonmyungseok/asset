import { NextRequest } from "next/server";
import { POST } from "@/app/api/v1/ai/briefing/route";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { writeCachedAiReport } from "@/lib/ai/cache";
import { AI_REPORT_DISCLAIMER } from "@/lib/ai/schema";
import type { AiBriefingResponse } from "@/types/api";
import { apiClient } from "../helpers/api-client";
import { prisma } from "@/lib/db";
import { getCategoryId } from "../helpers/seed-ids";

let tempCacheDir: string;
let prevCacheDirEnv: string | undefined;

beforeEach(() => {
  tempCacheDir = mkdtempSync(path.join(os.tmpdir(), "asset-ai-briefing-api-"));
  prevCacheDirEnv = process.env.AI_CACHE_DIR;
  process.env.AI_CACHE_DIR = tempCacheDir;
});

afterEach(() => {
  vi.useRealTimers();
  if (prevCacheDirEnv === undefined) {
    delete process.env.AI_CACHE_DIR;
  } else {
    process.env.AI_CACHE_DIR = prevCacheDirEnv;
  }
  rmSync(tempCacheDir, { recursive: true, force: true });
});

describe("AI briefing API (Phase G4-2)", () => {
  it("실제 템플릿 생성 결과와 가계부 분석의 월간 수치를 비교한다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-02-15T03:00:00.000Z"));
    const food = await getCategoryId("외식", "식비");
    const salary = await getCategoryId("급여");
    const expense = await prisma.ledgerTransaction.create({ data: {
      transaction_date: new Date("2027-01-10T00:00:00.000Z"),
      type: "expense", amount: 100000, category_id: food,
    } });
    await prisma.ledgerTransaction.createMany({ data: [
      { transaction_date: new Date("2027-02-10T00:00:00.000Z"), type: "reimbursement_in", amount: 40000, category_id: food, linked_transaction_id: expense.id },
      { transaction_date: new Date("2027-01-05T00:00:00.000Z"), type: "income", amount: 200000, category_id: salary },
      { transaction_date: new Date("2026-12-05T00:00:00.000Z"), type: "income", amount: 160000, category_id: salary },
      { transaction_date: new Date("2026-12-10T00:00:00.000Z"), type: "expense", amount: 80000, category_id: food },
    ] });

    const generatedResponse = await apiClient.post("/api/v1/ai/briefing", {
      json: { type: "monthly", year: 2027, month: 1, provider: "template", force: true },
    });
    expect(generatedResponse.status).toBe(200);
    const briefing = await generatedResponse.json<AiBriefingResponse>();
    expect(briefing.source).toBe("template");
    expect(briefing.monthly_comparison).toEqual({
      current_start: "2027-01-01", current_end: "2027-01-31",
      previous_start: "2026-12-01", previous_end: "2026-12-31",
      current_income: "200000", previous_income: "160000",
      current_expense: "60000", previous_expense: "80000",
    });

    const summaryResponse = await apiClient.get("/api/v1/ledger-transactions/summary?year=2027&month=1&basis=net");
    expect(summaryResponse.status).toBe(200);
    const summary = await summaryResponse.json<{ total_income: string; total_expense: string; net_expense: string; net_expense_cashflow: string }>();
    expect(String(summary.total_income)).toBe(briefing.monthly_comparison?.current_income);
    expect(String(summary.net_expense)).toBe(briefing.monthly_comparison?.current_expense);
    expect(String(summary.total_expense)).toBe("100000");
    expect(String(summary.net_expense_cashflow)).toBe("140000");
    expect(briefing.report?.cashflow_review).toContain("수입 200000원, 실소비 60000원(결제총액 100000원)");
    expect(briefing.report?.health_signals.find((signal) => signal.domain === "cashflow")?.summary).toContain("140000원 흑자");
  });
  it("스트림으로 준비 단계와 최종 결과를 순서대로 전달한다", async () => {
    const response = await POST(new NextRequest("http://localhost/api/v1/ai/briefing", {
      method: "POST", headers: { accept: "application/x-ndjson", "content-type": "application/json" },
      body: JSON.stringify({ type: "weekly", provider: "template", force: true }),
    }));
    const events = (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
    expect(events.map((event) => event.stage).filter(Boolean)).toEqual(["building", "cache", "template"]);
    expect(events.at(-1).result.source).toBe("template");
  });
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
        monthly_comparison: {
          current_start: "2027-01-01", current_end: "2027-01-20",
          previous_start: "2026-12-01", previous_end: "2026-12-20",
          current_income: "200", previous_income: "100", current_expense: "80", previous_expense: "60",
        },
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
    expect(data.monthly_comparison?.current_end).toBe("2027-01-20");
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
