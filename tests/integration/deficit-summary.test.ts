import { describe, expect, it } from "vitest";

import { apiClient } from "../helpers/api-client";
import { getAccountTypeId, getCategoryId } from "../helpers/seed-ids";

function padMonth(month: number) {
  return String(month).padStart(2, "0");
}

function shiftMonth(year: number, month: number, delta: number) {
  const date = new Date(year, month - 1 + delta, 1);
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
}

async function createExpense(categoryId: number, amount: number, date: string, isFixed = false) {
  const res = await apiClient.post("/api/v1/ledger-transactions", {
    json: {
      transaction_date: date,
      type: "expense",
      amount,
      category_id: categoryId,
      is_fixed: isFixed,
    },
  });
  expect(res.status).toBe(201);
}

describe("monthly report deficit response (M3-5)", () => {
  it("exposes deficit_response with real budget, increase, fixed and subscription data", async () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const foodParentId = await getCategoryId("식비");
    const foodLeafId = await getCategoryId("외식", "식비");
    const subscriptionLeafId = await getCategoryId("구독", "문화");

    const budgetRes = await apiClient.post("/api/v1/budgets", {
      json: { category_id: foodParentId, year, month, amount: 100000 },
    });
    expect(budgetRes.status).toBe(200);

    const currentDate = `${year}-${padMonth(month)}-15`;
    await createExpense(foodLeafId, 150000, currentDate);
    await createExpense(foodLeafId, 50000, currentDate, true);
    for (let back = 1; back <= 3; back += 1) {
      const prev = shiftMonth(year, month, -back);
      await createExpense(foodLeafId, 30000, `${prev.year}-${padMonth(prev.month)}-15`);
    }

    const recurringRes = await apiClient.post("/api/v1/recurring-items", {
      json: {
        type: "expense",
        amount: 11000,
        category_id: subscriptionLeafId,
        frequency: "monthly",
        day_of_month: 5,
        merchant: "테스트구독",
      },
    });
    expect(recurringRes.status).toBe(201);

    const summaryRes = await apiClient.get(
      `/api/v1/ledger-transactions/summary?year=${year}&month=${month}&group_by=category`,
    );
    expect(summaryRes.status).toBe(200);
    const data = await summaryRes.json<{
      deficit_response: {
        is_deficit: boolean;
        deficit: string;
        skipped_reason: string | null;
        budget_overruns: {
          items: Array<{
            category_key: string;
            budget: string;
            spent: string;
            overrun: string;
            usage_rate_percent: string;
          }>;
          skipped_invalid_count: number;
          skipped_reason: string | null;
        };
        top_increases: {
          top_n: number;
          items: Array<{
            category_key: string;
            current: string;
            avg_3m: string;
            delta: string;
            change_rate_percent: string | null;
            is_new: boolean;
          }>;
        };
        fixed_expense: {
          fixed_total: string;
          variable_total: string;
          gross_expense_total: string;
          fixed_ratio_percent: string | null;
        };
        subscriptions: {
          items: Array<{ name: string; monthly_amount: string; is_annualized: boolean }>;
          monthly_total: string;
          skipped_unsupported_count: number;
        };
      };
    }>();

    const deficit = data.deficit_response;
    expect(deficit.is_deficit).toBe(true);
    expect(deficit.deficit).toBe("200000");
    expect(deficit.skipped_reason).toBeNull();

    expect(deficit.budget_overruns.items).toHaveLength(1);
    expect(deficit.budget_overruns.items[0].category_key).toBe("식비");
    expect(deficit.budget_overruns.items[0].budget).toBe("100000");
    expect(deficit.budget_overruns.items[0].spent).toBe("200000");
    expect(deficit.budget_overruns.items[0].overrun).toBe("100000");
    expect(deficit.budget_overruns.items[0].usage_rate_percent).toBe("200");

    expect(deficit.top_increases.top_n).toBe(3);
    expect(deficit.top_increases.items).toHaveLength(1);
    expect(deficit.top_increases.items[0].category_key).toBe("식비");
    expect(deficit.top_increases.items[0].current).toBe("200000");
    expect(deficit.top_increases.items[0].avg_3m).toBe("30000");
    expect(deficit.top_increases.items[0].delta).toBe("170000");
    expect(deficit.top_increases.items[0].change_rate_percent).toBe("566.67");
    expect(deficit.top_increases.items[0].is_new).toBe(false);

    expect(deficit.fixed_expense.fixed_total).toBe("50000");
    expect(deficit.fixed_expense.variable_total).toBe("150000");
    expect(deficit.fixed_expense.gross_expense_total).toBe("200000");
    expect(deficit.fixed_expense.fixed_ratio_percent).toBe("25");

    expect(deficit.subscriptions.items).toHaveLength(1);
    expect(deficit.subscriptions.items[0].name).toBe("테스트구독");
    expect(deficit.subscriptions.items[0].monthly_amount).toBe("11000");
    expect(deficit.subscriptions.items[0].is_annualized).toBe(false);
    expect(deficit.subscriptions.monthly_total).toBe("11000");
    expect(deficit.subscriptions.skipped_unsupported_count).toBe(0);
  });

  it("marks balanced months NO_DEFICIT with NO_DATA budget fallback", async () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const incomeCategoryId = await getCategoryId("본봉", "급여");
    const depositTypeId = await getAccountTypeId("DEPOSIT");
    const accountRes = await apiClient.post("/api/v1/accounts", {
      json: { account_type_id: depositTypeId, name: "급여 계좌", cash_balance: 0 },
    });
    expect(accountRes.status).toBe(201);
    const { id: accountId } = await accountRes.json<{ id: number }>();

    const incomeRes = await apiClient.post("/api/v1/ledger-transactions", {
      json: {
        transaction_date: `${year}-${padMonth(month)}-15`,
        type: "income",
        amount: 500000,
        category_id: incomeCategoryId,
        account_id: accountId,
      },
    });
    expect(incomeRes.status).toBe(201);

    const summaryRes = await apiClient.get(
      `/api/v1/ledger-transactions/summary?year=${year}&month=${month}&group_by=category`,
    );
    expect(summaryRes.status).toBe(200);
    const data = await summaryRes.json<{
      deficit_response: {
        is_deficit: boolean;
        deficit: string;
        skipped_reason: string | null;
        budget_overruns: { skipped_reason: string | null };
      };
    }>();

    expect(data.deficit_response.is_deficit).toBe(false);
    expect(data.deficit_response.deficit).toBe("0");
    expect(data.deficit_response.skipped_reason).toBe("NO_DEFICIT");
    expect(data.deficit_response.budget_overruns.skipped_reason).toBe("NO_DATA");
  });
});
