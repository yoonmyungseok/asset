import { afterEach, expect, it, vi } from "vitest";
import { buildSanitizedAssetReport } from "@/lib/ai/asset-report-builder";
import { prisma } from "@/lib/db";
import { apiClient } from "../helpers/api-client";
import { getAccountTypeId } from "../helpers/seed-ids";

const priorTimestamp = "2026-12-31T00:00:00.000Z";
const priorIntraday = "2027-01-01T13:00:00.000Z";
const todayTimestamp = "2027-01-02T00:00:00.000Z";
const trendUrl = "/api/v1/dashboard/net-worth-trend";

function setKstMidnight() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-01T15:05:00.000Z"));
}

afterEach(() => vi.useRealTimers());

it("과거 조회에서 DB를 수정하지 않고 오늘 기록을 저장할 때도 이전 일자를 보존한다", async () => {
  setKstMidnight();
  const account = await prisma.account.create({
    data: { account_type_id: await getAccountTypeId("ISA"), name: "테스트 계좌", cash_balance: 3000 },
  });
  const liability = await prisma.liability.create({
    data: { type: "loan", name: "테스트 부채", current_balance: 1000 },
  });
  // 기존 DB에서 실제로 관찰된 ISO 문자열과 UTC 자정 외 정수 날짜를 재현한다.
  await prisma.$executeRaw`INSERT INTO daily_snapshots (snapshot_date, net_worth) VALUES (${priorTimestamp}, 1000)`;
  await prisma.dailySnapshot.create({
    data: { snapshot_date: new Date(priorIntraday), net_worth: 1500 },
  });
  const previousDay = new Date(priorIntraday);
  const accountBefore = await prisma.accountSnapshot.create({
    data: { account_id: account.id, snapshot_date: previousDay, balance_value: 500 },
  });
  const liabilityBefore = await prisma.liabilitySnapshot.create({
    data: { liability_id: liability.id, snapshot_date: previousDay, balance_value: 100 },
  });
  const daysBefore = await prisma.dailySnapshot.findMany({ orderBy: { id: "asc" } });

  const past = await apiClient.get(`${trendUrl}?from_date=2027-01-01&to_date=2027-01-01`);
  expect(past.status).toBe(200);
  expect(await past.json()).toMatchObject({ data: [{ date: priorIntraday, net_worth: "1500" }] });
  const accountHistory = await apiClient.get(`/api/v1/snapshots/accounts/${account.id}?to_date=2027-01-01`);
  expect(accountHistory.status).toBe(200);
  expect(await accountHistory.json()).toEqual([{ snapshot_date: "2027-01-01", balance_value: "500" }]);
  expect(await prisma.dailySnapshot.findMany({ orderBy: { id: "asc" } })).toEqual(daysBefore);
  expect(await prisma.accountSnapshot.findMany()).toEqual([accountBefore]);
  expect(await prisma.liabilitySnapshot.findMany()).toEqual([liabilityBefore]);

  const all = await apiClient.get(`${trendUrl}?range=all`);
  expect(all.status).toBe(200);
  expect(await all.json()).toMatchObject({ data: [
    { date: priorTimestamp, net_worth: "1000" },
    { date: priorIntraday, net_worth: "1500" },
    { date: todayTimestamp, net_worth: "2000" },
  ] });
  const daily = await apiClient.get("/api/v1/snapshots/daily?to_date=2027-01-01");
  expect(daily.status).toBe(200);
  expect(await daily.json()).toMatchObject([
    { snapshot_date: priorTimestamp, net_worth: "1000" },
    { snapshot_date: priorIntraday, net_worth: "1500" },
  ]);
  expect(await prisma.dailySnapshot.findMany({ where: { id: { in: daysBefore.map((row) => row.id) } }, orderBy: { id: "asc" } })).toEqual(daysBefore);
  expect(await prisma.accountSnapshot.findMany({ orderBy: { id: "asc" } })).toMatchObject([
    accountBefore,
    { snapshot_date: new Date(todayTimestamp), balance_value: account.cash_balance },
  ]);
  expect(await prisma.liabilitySnapshot.findMany({ orderBy: { id: "asc" } })).toMatchObject([
    liabilityBefore,
    { snapshot_date: new Date(todayTimestamp), balance_value: liability.current_balance },
  ]);

  const future = await apiClient.get(`${trendUrl}?from_date=2027-01-03&to_date=2027-01-03`);
  expect(future.status).toBe(200);
  expect(await future.json()).toEqual({ data: [] });
  expect(await prisma.dailySnapshot.count()).toBe(3);
});

it("대시보드와 브리핑이 KST 자정 이후 동일한 직전 스냅샷을 사용한다", async () => {
  setKstMidnight();
  await prisma.account.create({
    data: { account_type_id: await getAccountTypeId("DEPOSIT"), name: "테스트 계좌", cash_balance: 3000 },
  });
  // 더 최근인 행을 TEXT로 저장해 정수·문자열 혼용 시에도 날짜로 비교되는지 검증한다.
  await prisma.dailySnapshot.create({ data: { snapshot_date: new Date(priorTimestamp), net_worth: 1000 } });
  await prisma.$executeRaw`INSERT INTO daily_snapshots (snapshot_date, net_worth) VALUES (${priorIntraday}, 2000)`;
  await prisma.dailySnapshot.create({ data: { snapshot_date: new Date(todayTimestamp), net_worth: 2900 } });

  const overview = await apiClient.get("/api/v1/dashboard/overview");
  expect(overview.status).toBe(200);
  expect(await overview.json()).toMatchObject({
    net_worth_delta: { previous_date: "2027-01-01", change_amount: "1000", change_rate: "50" },
  });
  const { payload } = await buildSanitizedAssetReport(prisma, {
    reportType: "weekly", includePrevSummary: false,
  });
  expect(payload.period.as_of_date).toBe("2027-01-02");
  expect(payload.overview).toMatchObject({ net_worth_delta_amount: "1000", net_worth_delta_rate: "50" });
});
