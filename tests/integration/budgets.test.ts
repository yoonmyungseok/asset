import Decimal from "decimal.js";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { GET as listBudgets, POST as upsertBudgetRoute } from "@/app/api/v1/budgets/route";
import {
  DELETE as deleteBudget,
  PATCH as updateBudget,
} from "@/app/api/v1/budgets/[budgetId]/route";
import { prisma } from "@/lib/db";
import {
  getInternalTransferCategory,
  getReimbursementOutCategory,
} from "@/lib/services/bank-transfers";
import { getDeficitBudgetInputs } from "@/lib/services/budgets";
import { computeDeficitResponse } from "@/lib/services/deficit-response";
import { isBudgetableCategory } from "@/lib/utils/ledger";
import { getCategoryId } from "../helpers/seed-ids";

function budgetsUrl(year: number, month: number) {
  return `http://localhost:4000/api/v1/budgets?year=${year}&month=${month}`;
}

async function createExpense(categoryId: number, amount: number, date: string) {
  return prisma.ledgerTransaction.create({
    data: {
      transaction_date: new Date(`${date}T00:00:00.000Z`),
      type: "expense",
      amount,
      category_id: categoryId,
    },
  });
}

describe("budgets API (M3-1)", () => {
  it("supports upsert/list/update/delete on /api/v1/budgets", async () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const parentId = await getCategoryId("식비");

    const createRes = await upsertBudgetRoute(
      new NextRequest("http://localhost:4000/api/v1/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category_id: parentId, year, month, amount: 100000 }),
      }),
    );
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as {
      id: number;
      category_name: string;
      budget: string;
      spent: string;
      usage_rate_percent: string | null;
      overrun: string;
      is_overrun: boolean;
    };
    expect(created.category_name).toBe("식비");
    expect(created.budget).toBe("100000");
    expect(created.spent).toBe("0");
    expect(created.usage_rate_percent).toBe("0");
    expect(created.is_overrun).toBe(false);

    // 같은 (카테고리, 연, 월)로 다시 POST하면 행이 늘지 않고 금액만 갱신된다.
    const upsertRes = await upsertBudgetRoute(
      new NextRequest("http://localhost:4000/api/v1/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category_id: parentId, year, month, amount: 200000 }),
      }),
    );
    expect(upsertRes.status).toBe(200);
    const upserted = (await upsertRes.json()) as { id: number; budget: string };
    expect(upserted.id).toBe(created.id);
    expect(upserted.budget).toBe("200000");
    expect(await prisma.budget.count({ where: { year, month } })).toBe(1);

    const patchRes = await updateBudget(
      new NextRequest(`http://localhost:4000/api/v1/budgets/${created.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: 250000 }),
      }),
      { params: Promise.resolve({ budgetId: String(created.id) }) },
    );
    expect(patchRes.status).toBe(200);
    expect(((await patchRes.json()) as { budget: string }).budget).toBe("250000");

    const deleteRes = await deleteBudget(
      new NextRequest(`http://localhost:4000/api/v1/budgets/${created.id}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ budgetId: String(created.id) }) },
    );
    expect(deleteRes.status).toBe(204);

    const listRes = await listBudgets(new NextRequest(budgetsUrl(year, month)));
    expect(listRes.status).toBe(200);
    expect(((await listRes.json()) as { items: unknown[] }).items).toEqual([]);
  });

  it("reports spent/usage/overrun against gross expense in list", async () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const date = `${year}-${String(month).padStart(2, "0")}-15`;
    const parentId = await getCategoryId("식비");
    const leafId = await getCategoryId("외식", "식비");

    await upsertBudgetRoute(
      new NextRequest("http://localhost:4000/api/v1/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category_id: parentId, year, month, amount: 100000 }),
      }),
    );
    await createExpense(leafId, 150000, date);

    const listRes = await listBudgets(new NextRequest(budgetsUrl(year, month)));
    expect(listRes.status).toBe(200);
    const { items } = (await listRes.json()) as {
      items: Array<{
        category_name: string;
        budget: string;
        spent: string;
        usage_rate_percent: string | null;
        overrun: string;
        is_overrun: boolean;
      }>;
    };
    expect(items).toHaveLength(1);
    expect(items[0].category_name).toBe("식비");
    expect(items[0].spent).toBe("150000");
    expect(items[0].usage_rate_percent).toBe("150");
    expect(items[0].overrun).toBe("50000");
    expect(items[0].is_overrun).toBe(true);
  });

  it("rejects invalid budgets and missing rows", async () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const leafId = await getCategoryId("외식", "식비");

    // 잎 카테고리에는 예산을 설정할 수 없다 (M3-1 결정사항: 최상위 지출 카테고리만).
    const leafRes = await upsertBudgetRoute(
      new NextRequest("http://localhost:4000/api/v1/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category_id: leafId, year, month, amount: 100000 }),
      }),
    );
    expect(leafRes.status).toBe(422);

    const parentId = await getCategoryId("식비");
    const negativeRes = await upsertBudgetRoute(
      new NextRequest("http://localhost:4000/api/v1/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category_id: parentId, year, month, amount: -1000 }),
      }),
    );
    expect(negativeRes.status).toBe(422);

    const badMonthRes = await upsertBudgetRoute(
      new NextRequest("http://localhost:4000/api/v1/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category_id: parentId, year, month: 13, amount: 1000 }),
      }),
    );
    expect(badMonthRes.status).toBe(422);

    const missingCategoryRes = await upsertBudgetRoute(
      new NextRequest("http://localhost:4000/api/v1/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category_id: 999999, year, month, amount: 1000 }),
      }),
    );
    expect(missingCategoryRes.status).toBe(404);

    const missingListRes = await listBudgets(new NextRequest("http://localhost:4000/api/v1/budgets"));
    expect(missingListRes.status).toBe(422);

    const missingPatchRes = await updateBudget(
      new NextRequest("http://localhost:4000/api/v1/budgets/999999", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: 1000 }),
      }),
      { params: Promise.resolve({ budgetId: "999999" }) },
    );
    expect(missingPatchRes.status).toBe(404);

    const missingDeleteRes = await deleteBudget(
      new NextRequest("http://localhost:4000/api/v1/budgets/999999", {
        method: "DELETE",
      }),
      { params: Promise.resolve({ budgetId: "999999" }) },
    );
    expect(missingDeleteRes.status).toBe(404);
  });

  it("feeds M3-4 deficit response with real budget inputs", async () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const date = `${year}-${String(month).padStart(2, "0")}-15`;
    const parentId = await getCategoryId("식비");
    const leafId = await getCategoryId("외식", "식비");

    // 예산이 없으면 null → M3-4 NO_DATA 폴백.
    expect(await getDeficitBudgetInputs(prisma, year, month)).toBeNull();

    await upsertBudgetRoute(
      new NextRequest("http://localhost:4000/api/v1/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category_id: parentId, year, month, amount: 100000 }),
      }),
    );
    await createExpense(leafId, 150000, date);

    const inputs = await getDeficitBudgetInputs(prisma, year, month);
    expect(inputs).not.toBeNull();
    expect(inputs!.map((input) => input.categoryKey)).toEqual(["식비"]);
    expect(inputs![0].budget.toString()).toBe("100000");
    expect(inputs![0].spent.toString()).toBe("150000");

    const response = computeDeficitResponse({
      income: new Decimal(50000),
      netExpense: new Decimal(200000),
      budgets: inputs,
      categoryComparisons: [],
      fixedExpense: new Decimal(150000),
      variableExpense: new Decimal(50000),
      recurringItems: [],
    });
    expect(response.isDeficit).toBe(true);
    expect(response.budgetOverruns.items.map((item) => item.categoryKey)).toEqual(["식비"]);
    expect(response.budgetOverruns.items[0].overrun.toString()).toBe("50000");
  });

  it("excludes internal transfer and reimbursement-out categories from budgets", async () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const internalTransfer = await getInternalTransferCategory();
    const reimbursementOut = await getReimbursementOutCategory();

    // 화면 필터와 동일한 헬퍼 검증: 기본 지출 카테고리는 허용하고 비소비성 시스템 카테고리·잎·비활성은 제외한다.
    expect(
      isBudgetableCategory({
        parent_id: null,
        type: "expense",
        is_active: true,
        name: "식비",
      }),
    ).toBe(true);
    expect(isBudgetableCategory(internalTransfer)).toBe(false);
    expect(isBudgetableCategory(reimbursementOut)).toBe(false);
    expect(
      isBudgetableCategory({
        parent_id: null,
        type: "expense",
        is_active: false,
        name: "식비",
      }),
    ).toBe(false);
    expect(
      isBudgetableCategory({
        parent_id: 1,
        type: "expense",
        is_active: true,
        name: "외식",
      }),
    ).toBe(false);

    // POST API는 내부이체·반환예정 예산 설정을 422로 거부한다.
    for (const category of [internalTransfer, reimbursementOut]) {
      const res = await upsertBudgetRoute(
        new NextRequest("http://localhost:4000/api/v1/budgets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category_id: category.id, year, month, amount: 100000 }),
        }),
      );
      expect(res.status).toBe(422);
    }

    // DB에 이미 제외 대상 카테고리 예산 행이 있더라도 목록·적자 대응 입력에서 제외한다.
    await prisma.budget.createMany({
      data: [
        { category_id: internalTransfer.id, year, month, amount: 50000 },
        { category_id: reimbursementOut.id, year, month, amount: 30000 },
      ],
    });
    const listRes = await listBudgets(new NextRequest(budgetsUrl(year, month)));
    expect(listRes.status).toBe(200);
    expect(((await listRes.json()) as { items: unknown[] }).items).toEqual([]);
    expect(await getDeficitBudgetInputs(prisma, year, month)).toBeNull();
  });
});
