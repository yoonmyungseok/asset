import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET, POST } from "@/app/api/v1/savings-goal/coach/advice/route";
import { prisma } from "@/lib/db";
import { saveSavingsGoal } from "@/lib/services/savings-goal";
import { getCategoryId } from "../helpers/seed-ids";

describe("목표 코치 AI 조언 API (/api/v1/savings-goal/coach/advice)", () => {
  let cacheDir: string;
  let prevCacheDir: string | undefined;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-02-10T00:00:00Z"));
    cacheDir = mkdtempSync(path.join(tmpdir(), "savings-coach-api-test-"));
    prevCacheDir = process.env.AI_CACHE_DIR;
    process.env.AI_CACHE_DIR = cacheDir;
  });

  afterEach(() => {
    vi.useRealTimers();
    if (prevCacheDir === undefined) {
      delete process.env.AI_CACHE_DIR;
    } else {
      process.env.AI_CACHE_DIR = prevCacheDir;
    }
    rmSync(cacheDir, { recursive: true, force: true });
  });

  it("캐시가 없으면 GET은 cached: false와 advice: null을 반환한다", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      cached: false,
      period_key: "2027-02",
      source: null,
      advice: null,
    });
  });

  it("목표가 설정되지 않은 상태에서 POST 호출 시 422를 반환한다", async () => {
    const req = new NextRequest("http://localhost/api/v1/savings-goal/coach/advice", {
      method: "POST",
      body: JSON.stringify({ provider: "template" }),
    });
    const response = await POST(req);
    expect(response.status).toBe(422);
  });

  it("예산 초과가 없어도 목표 목적과 계좌 구성을 반영한 조언을 생성하고 계좌명·금융사명을 노출하지 않는다", async () => {
    const cashType = await prisma.accountType.findFirstOrThrow({ where: { category: "cash" } });
    const irpType = await prisma.accountType.findFirstOrThrow({ where: { code: "IRP" } });
    const cashAccount = await prisma.account.create({
      data: {
        name: "신한비밀주택통장",
        institution: "신한은행",
        cash_balance: 30_000_000,
        account_type_id: cashType.id,
      },
    });
    const irpAccount = await prisma.account.create({
      data: {
        name: "미래에셋비밀IRP",
        institution: "미래에셋증권",
        cash_balance: 10_000_000,
        account_type_id: irpType.id,
      },
    });

    await saveSavingsGoal(prisma, {
      target_amount: "100000000",
      target_month: "2029-12",
      account_ids: [cashAccount.id, irpAccount.id],
      purpose: "housing",
    });

    const req = new NextRequest("http://localhost/api/v1/savings-goal/coach/advice", {
      method: "POST",
      body: JSON.stringify({ provider: "template" }),
    });
    const response = await POST(req);
    expect(response.status).toBe(200);
    const body = await response.json();

    expect(body.source).toBe("template");
    expect(body.period_key).toBe("2027-02");
    expect(body.advice.headline).toContain("주택 자금");
    expect(body.advice.watchouts.some((item: string) => item.includes("연금 계좌"))).toBe(true);

    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain("신한비밀주택통장");
    expect(serialized).not.toContain("미래에셋비밀IRP");
    expect(serialized).not.toContain("신한은행");
    expect(serialized).not.toContain("미래에셋증권");
  });

  it("직전 월 예산 초과 항목이 있으면 우선 실천 항목에 반영한다", async () => {
    const cashType = await prisma.accountType.findFirstOrThrow({ where: { category: "cash" } });
    const account = await prisma.account.create({
      data: { name: "적립계좌A", cash_balance: 20_000_000, account_type_id: cashType.id },
    });
    const parent = await getCategoryId("식비");
    const dining = await getCategoryId("외식", "식비");
    await prisma.budget.create({ data: { category_id: parent, year: 2027, month: 1, amount: 300_000 } });
    await prisma.ledgerTransaction.create({
      data: {
        transaction_date: new Date("2027-01-12T00:00:00Z"),
        type: "expense",
        amount: 450_000,
        category_id: dining,
      },
    });

    await saveSavingsGoal(prisma, {
      target_amount: "100000000",
      target_month: "2029-12",
      account_ids: [account.id],
      purpose: "general",
    });

    const req = new NextRequest("http://localhost/api/v1/savings-goal/coach/advice", {
      method: "POST",
      body: JSON.stringify({ provider: "template" }),
    });
    const response = await POST(req);
    expect(response.status).toBe(200);
    const body = await response.json();

    expect(body.advice.action_items[0].title).toContain("식비");
    expect(body.advice.action_items[0].detail).toContain("150,000원");
  });
});
