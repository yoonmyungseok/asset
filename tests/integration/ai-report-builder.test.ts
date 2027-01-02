import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { buildSanitizedAssetReport } from "@/lib/ai/asset-report-builder";
import { computePayloadHash, writeCachedAiReport } from "@/lib/ai/cache";
import { buildAssetAiUserPrompt } from "@/lib/ai/gemini-client";
import { buildTemplateAssetReport } from "@/lib/ai/provider";
import { AI_REPORT_DISCLAIMER } from "@/lib/ai/schema";
import { prisma } from "@/lib/db";
import { getCategoryId } from "../helpers/seed-ids";

const tempDirs: string[] = [];

function createTempCacheDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "asset-prev-summary-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("buildSanitizedAssetReport (Phase G1 integration)", () => {
  it("builds sanitized monthly payload reusing existing services and strips all forbidden fields", async () => {
    const year = 2027;
    const month = 1;

    const dcType = await prisma.accountType.findUniqueOrThrow({ where: { code: "DC_PENSION" } });
    const isaType = await prisma.accountType.findUniqueOrThrow({ where: { code: "ISA" } });
    const checkingType = await prisma.accountType.findUniqueOrThrow({ where: { code: "CHECKING" } });

    const dcAccount = await prisma.account.create({
      data: {
        account_type_id: dcType.id,
        name: "우리은행 퇴직연금DC 홍길동",
        institution: "우리은행",
        cash_balance: 1_000_000,
        metadata_json: { account_number: "1002-123-456789", note: "비공개메모" },
      },
    });
    const isaAccount = await prisma.account.create({
      data: {
        account_type_id: isaType.id,
        name: "삼성증권 중개형ISA",
        institution: "삼성증권",
        cash_balance: 500_000,
        metadata_json: { isa_maturity_date: "2029-05-15", secret_memo: "비공개" },
      },
    });
    const checkingAccount = await prisma.account.create({
      data: {
        account_type_id: checkingType.id,
        name: "토스뱅크 급여통장",
        institution: "토스뱅크",
        cash_balance: 5_000_000,
      },
    });

    await prisma.holding.createMany({
      data: [
        {
          account_id: dcAccount.id,
          asset_class: "bond_mixed",
          symbol: "438080",
          name: "ACE 미국S&P500미국채혼합50액티브",
          quantity: 100,
          avg_cost_price: 10_000,
          last_market_price: 12_000,
        },
        {
          account_id: isaAccount.id,
          asset_class: "stock",
          symbol: "360750",
          name: "TIGER 미국S&P500",
          quantity: 100,
          avg_cost_price: 15_000,
          last_market_price: 18_000,
        },
      ],
    });

    await prisma.accountTargetAllocation.createMany({
      data: [
        { account_id: dcAccount.id, target_weight_percent: 60, tolerance_band_percent: 5 },
        { account_id: isaAccount.id, target_weight_percent: 40, tolerance_band_percent: 5 },
      ],
    });

    const liability = await prisma.liability.create({
      data: {
        type: "credit_card",
        name: "신한카드 미결제액",
        institution: "신한카드",
        original_amount: 1_000_000,
        current_balance: 600_000,
        interest_rate: 12.5,
        notes: "개인 메모 900101-1234567",
      },
    });
    await prisma.liabilityInstallment.create({
      data: {
        liability_id: liability.id,
        name: "노트북 할부",
        total_amount: 600_000,
        remaining_amount: 400_000,
        total_months: 6,
        remaining_months: 4,
        memo: "상호명 노출 금지",
      },
    });

    const card = await prisma.card.create({
      data: {
        name: "신한 Mr.Life",
        card_type: "credit",
        institution: "신한카드",
        last_four: "8765",
        linked_liability_id: liability.id,
      },
    });
    await prisma.cardBenefit.create({
      data: {
        card_id: card.id,
        category: "식비",
        title: "편의점 10% 할인",
        benefit_type: "discount",
        rate_or_amount: "10%",
        monthly_limit: "10000",
        min_spending: 300_000,
      },
    });

    const salaryCategoryId = await getCategoryId("급여");
    const foodParentId = await getCategoryId("식비");
    const foodLeafId = await getCategoryId("외식", "식비");
    const subscriptionLeafId = await getCategoryId("구독", "문화");

    await prisma.budget.create({
      data: { category_id: foodParentId, year, month, amount: 200_000 },
    });

    await prisma.recurringItem.create({
      data: {
        merchant: "넷플릭스 프리미엄 구독",
        type: "expense",
        amount: 17_000,
        frequency: "monthly",
        day_of_month: 10,
        category_id: subscriptionLeafId,
        account_id: checkingAccount.id,
        is_active: true,
      },
    });

    await prisma.ledgerTransaction.createMany({
      data: [
        {
          transaction_date: new Date("2027-01-05T00:00:00.000Z"),
          type: "income",
          amount: 4_000_000,
          category_id: salaryCategoryId,
          account_id: checkingAccount.id,
          merchant: "주식회사 비밀회사",
          memo: "1월 급여 홍길동",
        },
        {
          transaction_date: new Date("2027-01-12T00:00:00.000Z"),
          type: "expense",
          amount: 350_000,
          category_id: foodLeafId,
          card_id: card.id,
          merchant: "강남역 비싼식당",
          memo: "회식 적요 절대금지",
        },
      ],
    });

    // 2027 연말정산 총급여 설정 (시드된 2027 기준표 존재 여부 확인 후 업데이트)
    const rule2027 = await prisma.taxCardRuleYear.findUnique({ where: { year: 2027 } });
    if (rule2027) {
      await prisma.userSettings.upsert({
        where: { id: 1 },
        update: { total_salary: 68_000_000, child_count: 1 },
        create: { id: 1, total_salary: 68_000_000, child_count: 1 },
      });
    }

    const result = await buildSanitizedAssetReport(prisma, {
      reportType: "monthly",
      year,
      month,
      asOf: new Date("2027-01-20T09:00:00+09:00"),
      redactNames: ["홍길동"],
    });

    const jsonText = JSON.stringify(result.payload);

    // 1. 금지 6대 항목이 페이로드 어디에도 없어야 한다.
    for (const forbidden of [
      "우리은행",
      "삼성증권",
      "토스뱅크",
      "신한카드",
      "신한 Mr.Life",
      "8765",
      "1002-123-456789",
      "900101-1234567",
      "홍길동",
      "주식회사 비밀회사",
      "강남역 비싼식당",
      "회식 적요 절대금지",
      "비공개메모",
      "넷플릭스 프리미엄 구독",
      "노트북 할부",
    ]) {
      expect(jsonText).not.toContain(forbidden);
    }

    // 2. 별칭 치환 확인
    expect(result.payload.accounts.some((a) => a.alias === "DC_PENSION #1")).toBe(true);
    expect(result.payload.accounts.some((a) => a.alias === "ISA #1")).toBe(true);
    expect(result.payload.cards?.[0]?.alias).toBe("신용카드 #1");
    expect(result.payload.liabilities?.[0]?.alias).toBe("신용카드 부채 #1");

    // 3. G0-1 확정 규칙 검증: 종목코드/종목명 포함, 구독 합계만 포함, 총급여 원값 포함
    expect(result.payload.portfolio?.holdings.some((h) => h.symbol === "438080")).toBe(true);
    expect(
      result.payload.portfolio?.holdings.some((h) => h.name === "TIGER 미국S&P500"),
    ).toBe(true);
    expect(result.payload.cashflow?.subscription_monthly_total).toBe("17000");
    expect(result.payload.cashflow?.subscription_count).toBe(1);
    // 일반 카드대금: 신용카드 연결 부채 1건, 잔액 합계만 포함 (이름·기관명 없음은 위 금지 목록으로 검증)
    expect(result.payload.cashflow?.surplus_allocation.card_balance_count).toBe(1);
    expect(result.payload.cashflow?.surplus_allocation.card_balance_total).toBe("600000");
    if (rule2027) {
      expect(result.payload.tax?.total_salary).toBe(68_000_000);
    }
    expect(result.estimated_tokens).toBeGreaterThan(50);
  });

  it("includes only relevant sections for portfolio and tax report types", async () => {
    const portfolioResult = await buildSanitizedAssetReport(prisma, {
      reportType: "portfolio",
      year: 2027,
      month: 1,
    });
    expect(portfolioResult.payload.portfolio).toBeDefined();
    expect(portfolioResult.payload.cashflow).toBeUndefined();
    expect(portfolioResult.payload.tax).toBeUndefined();

    const taxResult = await buildSanitizedAssetReport(prisma, {
      reportType: "tax",
      year: 2027,
      month: 1,
    });
    expect(taxResult.payload.portfolio).toBeUndefined();
    expect(taxResult.payload.cashflow).toBeUndefined();
  });

  it("attaches sanitized prev_summary from previous month cache and drops contaminated cache (Phase G5-2)", async () => {
    const cacheDir = createTempCacheDir();
    const hash = computePayloadHash({ prev: true });

    // 1) 정상 직전 월(2026-12) 캐시 작성 → 2027-01 페이로드에 prev_summary 포함 확인
    writeCachedAiReport(
      {
        schema_version: "1.0",
        report_type: "monthly",
        period_key: "2026-12",
        input_hash: hash,
        source: "gemini",
        model: "gemini-3.8-flash",
        attempted_models: ["gemini:gemini-3.8-flash"],
        created_at: "2026-12-31T09:00:00.000Z",
        report: {
          headline: "2026년 12월 순자산 안정 유지",
          health_signals: [{ domain: "cashflow", status: "watch", summary: "식비 예산 초과" }],
          cross_insights: ["전월 대비 지출 증가"],
          cashflow_review: "현금흐름 점검 필요",
          portfolio_review: "포트폴리오 균형",
          tax_strategy: "연말정산 미분류 정리 필요",
          action_items: [
            {
              priority: 1,
              category: "cashflow",
              title: "외식 예산 한도 재설정",
              rationale: "예산 대비 20% 초과",
            },
          ],
          disclaimer: AI_REPORT_DISCLAIMER,
        },
      },
      cacheDir,
    );

    const withPrev = await buildSanitizedAssetReport(prisma, {
      reportType: "monthly",
      year: 2027,
      month: 1,
      cacheDir,
    });

    expect(withPrev.payload.prev_summary).toEqual({
      period_key: "2026-12",
      headline: "2026년 12월 순자산 안정 유지",
      health_signals: [{ domain: "cashflow", status: "watch", summary: "식비 예산 초과" }],
      action_items: [
        { priority: 1, category: "cashflow", title: "외식 예산 한도 재설정" },
      ],
    });
    expect(buildAssetAiUserPrompt(withPrev.payload)).toContain("prev_summary");
    expect(buildTemplateAssetReport(withPrev.payload).cross_insights.join(" ")).toContain(
      "2026-12",
    );

    // 2) 오염된 직전 캐시(금융사명 포함) → Fail-Closed로 prev_summary 안전 제외
    writeCachedAiReport(
      {
        schema_version: "1.0",
        report_type: "monthly",
        period_key: "2026-12",
        input_hash: hash,
        source: "gemini",
        model: "gemini-3.8-flash",
        attempted_models: ["gemini:gemini-3.8-flash"],
        created_at: "2026-12-31T09:00:00.000Z",
        report: {
          headline: "우리은행 계좌 잔액 증가",
          health_signals: [{ domain: "cashflow", status: "good", summary: "양호" }],
          cross_insights: ["인사이트"],
          cashflow_review: "양호",
          portfolio_review: "양호",
          tax_strategy: "양호",
          action_items: [
            { priority: 1, category: "cashflow", title: "유지", rationale: "정상" },
          ],
          disclaimer: AI_REPORT_DISCLAIMER,
        },
      },
      cacheDir,
    );

    const droppedPrev = await buildSanitizedAssetReport(prisma, {
      reportType: "monthly",
      year: 2027,
      month: 1,
      cacheDir,
    });
    expect(droppedPrev.payload.prev_summary).toBeUndefined();
    expect(JSON.stringify(droppedPrev.payload)).not.toContain("우리은행");
  });
});
