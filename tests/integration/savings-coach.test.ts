import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { createSavingsCoachReview, getSavingsCoach } from "@/lib/services/savings-coach";
import { saveSavingsGoal } from "@/lib/services/savings-goal";
import { getCategoryId } from "../helpers/seed-ids";
import { GET, POST } from "@/app/api/v1/savings-goal/coach/route";

describe("월간 목표 행동과 적립 비교", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2027-02-10T00:00:00Z")); });
  afterEach(() => vi.useRealTimers());

  it("연결 정산을 반영해 행동을 저장하고 실행월 완료 후 적립을 비교한다", async () => {
    const type = await prisma.accountType.findFirstOrThrow({ where: { category: "cash" } });
    const source = await prisma.account.create({ data: { name: "급여", account_type_id: type.id } });
    const target = await prisma.account.create({ data: { name: "목표", account_type_id: type.id } });
    const other = await prisma.account.create({ data: { name: "다른 목표", account_type_id: type.id } });
    const parent = await getCategoryId("식비");
    const food = await getCategoryId("외식", "식비");
    await prisma.budget.create({ data: { category_id: parent, year: 2027, month: 1, amount: 100000 } });
    const expense = await prisma.ledgerTransaction.create({ data: { transaction_date: new Date("2027-01-04T00:00:00Z"), type: "expense", amount: 200000, category_id: food } });
    await prisma.ledgerTransaction.createMany({ data: [
      { transaction_date: new Date("2027-02-03T00:00:00Z"), type: "reimbursement_in", amount: 30000, category_id: food, linked_transaction_id: expense.id },
      { transaction_date: new Date("2027-01-10T00:00:00Z"), type: "transfer", amount: 1000000, category_id: food, account_id: source.id, to_account_id: target.id },
      { transaction_date: new Date("2027-03-10T00:00:00Z"), type: "transfer", amount: 1300000, category_id: food, account_id: source.id, to_account_id: target.id },
    ] });
    const settings = { target_amount: "100000000", target_month: "2029-12", account_ids: [target.id] };
    await saveSavingsGoal(prisma, settings);
    expect((await POST()).status).toBe(204);
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.proposal.action_month).toBe("2027-03");
    const created = await prisma.savingsCoachReview.findFirstOrThrow();
    expect(created).toMatchObject({ action_month: "2027-03", baseline_month: "2027-01", baseline_amount: "1000000", actions: [{ category: "식비", spent: "170000", budget: "100000", overrun: "70000" }] });
    await createSavingsCoachReview(prisma);
    expect(await prisma.savingsCoachReview.count()).toBe(1);
    vi.setSystemTime(new Date("2027-03-15T00:00:00Z"));
    expect((await prisma.$transaction((tx) => getSavingsCoach(tx))).comparison).toBeNull();
    vi.setSystemTime(new Date("2027-04-01T00:00:00Z"));
    expect((await prisma.$transaction((tx) => getSavingsCoach(tx))).comparison).toMatchObject({ status: "compared", actual: "1300000", difference: "300000" });
    await saveSavingsGoal(prisma, { ...settings, account_ids: [other.id] });
    await saveSavingsGoal(prisma, settings);
    expect((await prisma.$transaction((tx) => getSavingsCoach(tx))).comparison).toMatchObject({ status: "accounts_changed", difference: null });
  });

  it("예산 초과 근거가 없으면 제안을 만들지 않는다", async () => {
    const type = await prisma.accountType.findFirstOrThrow({ where: { category: "cash" } });
    const target = await prisma.account.create({ data: { name: "목표", account_type_id: type.id } });
    await saveSavingsGoal(prisma, { target_amount: "100000000", target_month: "2029-01", account_ids: [target.id] });
    await expect(createSavingsCoachReview(prisma)).rejects.toThrow("근거가 부족");
    expect(await prisma.savingsCoachReview.count()).toBe(0);
  });

  it("기준월에 이체가 없으면 실행월 이체가 있어도 증가 여부를 판단하지 않는다", async () => {
    const type = await prisma.accountType.findFirstOrThrow({ where: { category: "cash" } });
    const source = await prisma.account.create({ data: { name: "급여", account_type_id: type.id } });
    const target = await prisma.account.create({ data: { name: "목표", account_type_id: type.id } });
    const parent = await getCategoryId("식비");
    const food = await getCategoryId("외식", "식비");
    await prisma.budget.create({ data: { category_id: parent, year: 2027, month: 1, amount: 10 } });
    await prisma.ledgerTransaction.create({ data: { transaction_date: new Date("2027-01-04T00:00:00Z"), type: "expense", amount: 20, category_id: food } });
    await saveSavingsGoal(prisma, { target_amount: "100000000", target_month: "2029-01", account_ids: [target.id] });
    await createSavingsCoachReview(prisma);
    await prisma.ledgerTransaction.create({ data: { transaction_date: new Date("2027-03-10T00:00:00Z"), type: "transfer", amount: 100, category_id: food, account_id: source.id, to_account_id: target.id } });
    vi.setSystemTime(new Date("2027-04-01T00:00:00Z"));
    expect((await prisma.$transaction((tx) => getSavingsCoach(tx))).comparison).toMatchObject({ status: "insufficient_data", baseline: null, actual: "100", difference: null });
  });
});
