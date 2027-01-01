import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { buildSanitizedAssetReport } from "@/lib/ai/asset-report-builder";
import { buildMonthlyComparison } from "@/lib/ai/monthly-comparison";
import { apiClient } from "../helpers/api-client";
import { getCategoryId } from "../helpers/seed-ids";

describe("월간 브리핑 현금흐름 비교", () => {
  it("다음 달 정산을 원거래 월에 반영하고 월중 전월 동기간을 비교한다", async () => {
    const category = await getCategoryId("외식", "식비");
    const salary = await getCategoryId("급여");
    const original = await prisma.ledgerTransaction.create({ data: {
      transaction_date: new Date("2027-01-10T00:00:00Z"), type: "expense", amount: 100000, category_id: category,
    } });
    await prisma.ledgerTransaction.createMany({ data: [
      { transaction_date: new Date("2027-02-20T00:00:00Z"), type: "reimbursement_in", amount: 40000, category_id: category, linked_transaction_id: original.id },
      { transaction_date: new Date("2027-01-25T00:00:00Z"), type: "expense", amount: 30000, category_id: category },
      { transaction_date: new Date("2027-02-10T00:00:00Z"), type: "expense", amount: 80000, category_id: category },
      { transaction_date: new Date("2027-02-25T00:00:00Z"), type: "expense", amount: 90000, category_id: category },
      { transaction_date: new Date("2027-01-05T00:00:00Z"), type: "income", amount: 200000, category_id: salary },
      { transaction_date: new Date("2027-02-05T00:00:00Z"), type: "income", amount: 220000, category_id: salary },
    ] });

    const january = await buildSanitizedAssetReport(prisma, { reportType: "monthly", year: 2027, month: 1, asOf: new Date("2027-03-01T00:00:00Z") });
    const summaryResponse = await apiClient.get("/api/v1/ledger-transactions/summary?year=2027&month=1&basis=net");
    const summary = await summaryResponse.json<{ net_expense: string }>();
    expect(january.payload.cashflow?.net_expense).toBe("90000");
    expect(String(summary.net_expense)).toBe("90000");
    expect(january.payload.cashflow?.recent_months.at(-1)?.net_expense).toBe("90000");

    const comparison = await buildMonthlyComparison(prisma, 2027, 2, "2027-02-15");
    expect(comparison).toEqual({
      current_start: "2027-02-01", current_end: "2027-02-15",
      previous_start: "2027-01-01", previous_end: "2027-01-15",
      current_income: "220000", previous_income: "200000",
      current_expense: "80000", previous_expense: "60000",
    });
    const february = await buildSanitizedAssetReport(prisma, { reportType: "monthly", year: 2027, month: 2, asOf: new Date("2027-02-15T00:00:00Z") });
    expect(february.payload.cashflow?.prev_month_expense_change_rate).toBe("33.33");
    expect(february.payload.monthly_comparison).toEqual(comparison);
  });

  it("완료된 월은 길이가 달라도 전월 전체와 비교한다", async () => {
    const comparison = await buildMonthlyComparison(prisma, 2027, 2, "2027-03-01");
    expect(comparison?.current_end).toBe("2027-02-28");
    expect(comparison?.previous_end).toBe("2027-01-31");
  });
});
