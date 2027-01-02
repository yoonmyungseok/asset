import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PUT } from "@/app/api/v1/savings-goal/route";
import { prisma } from "@/lib/db";
import type { SavingsGoalResponse, SavingsGoalSettings } from "@/types/api";
import { getCategoryId } from "../helpers/seed-ids";

const path = "http://localhost/api/v1/savings-goal";

function save(settings: SavingsGoalSettings) {
  return PUT(new Request(path, { method: "PUT", body: JSON.stringify(settings) }));
}

async function read(): Promise<SavingsGoalResponse> {
  const response = await GET();
  expect(response.status).toBe(200);
  return response.json();
}

async function createAccount(name: string, balance: number, active = true) {
  const accountType = await prisma.accountType.findFirstOrThrow({ where: { category: "cash" } });
  return prisma.account.create({ data: {
    name, cash_balance: balance, account_type_id: accountType.id, is_active: active,
  } });
}

describe("목표 코치 API", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // UTC 1월 말에도 서울 날짜가 2월이면 1월을 완료 월로 사용한다.
    vi.setSystemTime(new Date("2027-01-31T15:30:00Z"));
  });

  afterEach(() => vi.useRealTimers());

  it("목표를 직접 설정하고 이체 이력으로 전망을 계산한 뒤 목표 변경을 반영한다", async () => {
    const main = await createAccount("목표 통장", 60_000_000);
    const second = await createAccount("목표 예비 통장", 4_000_000);
    const salary = await createAccount("생활 통장", 9_000_000);
    const windfall = await createAccount("별도 통장", 9_000_000);
    const category = await getCategoryId("급여");
    const settings = { target_amount: "100000000", target_month: "2029-02", account_ids: [main.id, second.id] };
    expect(await read()).toMatchObject({ as_of_date: "2027-02-01", goal: null, progress: null });
    expect(await prisma.savingsGoal.count()).toBe(0);
    expect((await save(settings)).status).toBe(204);
    expect((await read()).progress).toMatchObject({
      current_amount: "64000000", progress_percent: 64, required_monthly_amount: "1500000",
      estimated_month: null, forecast: "insufficient_history",
    });

    function transfer(date: string, from: number, to: number, amount: number) {
      return { transaction_date: new Date(`${date}T00:00:00Z`), type: "transfer",
        account_id: from, to_account_id: to, amount, category_id: category };
    }
    await prisma.ledgerTransaction.createMany({ data: [
      transfer("2026-11-02", salary.id, main.id, 1_800_000),
      transfer("2026-12-02", salary.id, main.id, 1_400_000),
      transfer("2027-01-02", salary.id, main.id, 900_000),
      transfer("2026-11-03", windfall.id, main.id, 20_000_000),
      transfer("2026-11-29", main.id, salary.id, 600_000),
      transfer("2026-12-31", main.id, salary.id, 300_000),
      transfer("2027-01-31", second.id, main.id, 4_000_000),
      transfer("2027-02-01", salary.id, main.id, 20_000_000),
    ] });

    const first = await read();
    expect(first.goal).toEqual(settings);
    expect(first.progress).toMatchObject({
      remaining_amount: "36000000", monthly_pace: "1100000", estimated_month: "2029-11", forecast: "estimated",
    });

    const edited = { target_amount: "120000000", target_month: "2029-08", account_ids: [main.id] };
    expect((await save(edited)).status).toBe(204);
    expect(await prisma.savingsGoal.count()).toBe(1);
    expect(await read()).toMatchObject({
      goal: edited,
      progress: { current_amount: "60000000", progress_percent: 50, required_monthly_amount: "2000000" },
    });
  });

  it("잘못된 설정을 거부하고 비활성·삭제 계좌가 생기면 불완전한 진행률 표시를 보류한다", async () => {
    const first = await createAccount("목표 계좌", 40_000_000);
    const second = await createAccount("두 번째 목표 계좌", 30_000_000);
    const inactive = await createAccount("해지 계좌", 0, false);
    const settings = { target_amount: "100000000", target_month: "2028-12", account_ids: [first.id, second.id] };
    expect((await save(settings)).status).toBe(204);
    for (const invalid of [
      { target_amount: "0" }, { target_amount: "1.5" }, { target_month: "2027-01" }, { target_month: "2028-13" },
      { account_ids: [] }, { account_ids: [first.id, first.id] }, { account_ids: [inactive.id] }, { account_ids: [999_999] },
    ]) {
      expect((await save({ ...settings, ...invalid })).status).toBe(422);
    }
    expect((await read()).goal).toEqual(settings);

    await prisma.account.update({ where: { id: first.id }, data: { is_active: false } });
    await prisma.account.delete({ where: { id: second.id } });
    expect(await read()).toMatchObject({ goal: settings, unavailable_account_ids: settings.account_ids, progress: null });
  });

  it("월 적립액을 원 단위로 올림하고 당월 기한과 달성 상태를 처리한다", async () => {
    const account = await createAccount("목표 계좌", 1);
    const settings = { target_amount: "100000000", target_month: "2027-05", account_ids: [account.id] };
    expect((await save(settings)).status).toBe(204);
    expect((await read()).progress).toMatchObject({ required_monthly_amount: "33333333" });
    expect((await save({ ...settings, target_amount: "100000001" })).status).toBe(204);
    expect((await read()).progress).toMatchObject({ required_monthly_amount: "33333334" });

    expect((await save({ ...settings, target_month: "2027-02" })).status).toBe(204);
    expect((await read()).progress).toMatchObject({ required_monthly_amount: null });
    await prisma.account.update({ where: { id: account.id }, data: { cash_balance: 100_000_001 } });
    expect((await read()).progress).toMatchObject({ remaining_amount: "0", forecast: "reached" });
  });

  it("완료 3개월의 이체가 있어도 순적립 속도가 0 이하이면 달성월을 계산하지 않는다", async () => {
    const goal = await createAccount("목표 계좌", 9000);
    const source = await createAccount("생활 계좌", 2000);
    const category = await getCategoryId("급여");
    await prisma.ledgerTransaction.createMany({ data: ["2026-11-01", "2026-12-01", "2027-01-01"].map((date) => ({
      transaction_date: new Date(`${date}T00:00:00Z`), type: "transfer", account_id: goal.id,
      to_account_id: source.id, amount: 1000, category_id: category,
    })) });
    expect((await save({ target_amount: "100000000", target_month: "2029-01", account_ids: [goal.id] })).status).toBe(204);
    expect((await read()).progress).toMatchObject({ monthly_pace: "-1000", estimated_month: null, forecast: "non_positive_pace" });
  });

  it("목표 목적(purpose)을 저장·변경·해제하고 잘못된 목적값은 거부한다", async () => {
    const account = await createAccount("주택 청약 외 계좌", 25_000_000);
    const base = { target_amount: "100000000", target_month: "2029-12", account_ids: [account.id] };

    expect((await save({ ...base, purpose: "housing" })).status).toBe(204);
    expect((await read()).goal).toEqual({ ...base, purpose: "housing" });

    expect((await save({ ...base, purpose: "retirement" })).status).toBe(204);
    expect((await read()).goal).toEqual({ ...base, purpose: "retirement" });

    expect((await save({ ...base, purpose: null })).status).toBe(204);
    expect((await read()).goal).toEqual(base);

    const invalidResponse = await PUT(
      new Request(path, {
        method: "PUT",
        body: JSON.stringify({ ...base, purpose: "unknown_purpose" }),
      }),
    );
    expect(invalidResponse.status).toBe(422);
  });
});
