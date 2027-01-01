import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { DELETE as deleteAccount } from "@/app/api/v1/accounts/[accountId]/route";
import { DELETE as deleteLiability } from "@/app/api/v1/liabilities/[liabilityId]/route";
import { prisma } from "@/lib/db";
import { getAccountTypeId } from "../helpers/seed-ids";

function callDeleteAccount(accountId: number) {
  return deleteAccount(
    new NextRequest(`http://localhost:4000/api/v1/accounts/${accountId}`, {
      method: "DELETE",
    }),
    { params: Promise.resolve({ accountId: String(accountId) }) },
  );
}

function callDeleteLiability(liabilityId: number) {
  return deleteLiability(
    new NextRequest(`http://localhost:4000/api/v1/liabilities/${liabilityId}`, {
      method: "DELETE",
    }),
    { params: Promise.resolve({ liabilityId: String(liabilityId) }) },
  );
}

describe("계좌·부채 삭제 시 스냅샷 정리 및 연관 데이터 보호", () => {
  it("연관 데이터가 없는 계좌를 삭제하면 account_snapshots도 함께 삭제된다", async () => {
    const typeId = await getAccountTypeId("CHECKING");
    const account = await prisma.account.create({
      data: { account_type_id: typeId, name: "삭제 테스트 계좌", cash_balance: 0 },
    });
    await prisma.accountSnapshot.create({
      data: {
        snapshot_date: new Date("2027-01-01T00:00:00.000Z"),
        account_id: account.id,
        balance_value: 0,
      },
    });

    const res = await callDeleteAccount(account.id);
    expect(res.status).toBe(204);
    expect(await prisma.account.findUnique({ where: { id: account.id } })).toBeNull();
    expect(await prisma.accountSnapshot.count({ where: { account_id: account.id } })).toBe(0);
  });

  it("연간 한도·목표 비중이 있는 계좌는 400으로 삭제를 차단하고 스냅샷도 보존한다", async () => {
    const typeId = await getAccountTypeId("ISA");
    const account = await prisma.account.create({
      data: { account_type_id: typeId, name: "한도 테스트 ISA", cash_balance: 0 },
    });
    await prisma.accountSnapshot.create({
      data: {
        snapshot_date: new Date("2027-01-01T00:00:00.000Z"),
        account_id: account.id,
        balance_value: 100000,
      },
    });
    await prisma.accountYearlyLimit.create({
      data: { account_id: account.id, year: 2027, contribution_limit: 20000000, contributed_amount: 0 },
    });

    const res = await callDeleteAccount(account.id);
    expect(res.status).toBe(400);
    expect(await prisma.account.findUnique({ where: { id: account.id } })).not.toBeNull();
    expect(await prisma.accountSnapshot.count({ where: { account_id: account.id } })).toBe(1);

    // 한도 제거 후 목표 비중만 있어도 차단
    await prisma.accountYearlyLimit.deleteMany({ where: { account_id: account.id } });
    await prisma.accountTargetAllocation.create({
      data: { account_id: account.id, target_weight_percent: 100, tolerance_band_percent: 5 },
    });

    const res2 = await callDeleteAccount(account.id);
    expect(res2.status).toBe(400);
    expect(await prisma.accountSnapshot.count({ where: { account_id: account.id } })).toBe(1);
  });

  it("연관 데이터가 없는 부채를 삭제하면 liability_snapshots도 함께 삭제된다", async () => {
    const liability = await prisma.liability.create({
      data: { type: "loan", name: "삭제 테스트 부채", original_amount: 0, current_balance: 0 },
    });
    await prisma.liabilitySnapshot.create({
      data: {
        snapshot_date: new Date("2027-01-01T00:00:00.000Z"),
        liability_id: liability.id,
        balance_value: 0,
      },
    });

    const res = await callDeleteLiability(liability.id);
    expect(res.status).toBe(204);
    expect(await prisma.liability.findUnique({ where: { id: liability.id } })).toBeNull();
    expect(await prisma.liabilitySnapshot.count({ where: { liability_id: liability.id } })).toBe(0);
  });

  it("부채 거래 또는 연결 카드가 있으면 400으로 삭제를 차단하고 스냅샷도 보존한다", async () => {
    const liability = await prisma.liability.create({
      data: { type: "credit_card", name: "거래 테스트 부채", original_amount: 0, current_balance: 50000 },
    });
    await prisma.liabilitySnapshot.create({
      data: {
        snapshot_date: new Date("2027-01-01T00:00:00.000Z"),
        liability_id: liability.id,
        balance_value: 50000,
      },
    });
    await prisma.liabilityTransaction.create({
      data: {
        liability_id: liability.id,
        transaction_date: new Date("2027-01-01T00:00:00.000Z"),
        type: "charge",
        amount: 50000,
      },
    });

    const txBlocked = await callDeleteLiability(liability.id);
    expect(txBlocked.status).toBe(400);
    expect(await prisma.liabilitySnapshot.count({ where: { liability_id: liability.id } })).toBe(1);

    await prisma.liabilityTransaction.deleteMany({ where: { liability_id: liability.id } });
    await prisma.card.create({
      data: { name: "연결 카드", card_type: "credit", linked_liability_id: liability.id },
    });

    const cardBlocked = await callDeleteLiability(liability.id);
    expect(cardBlocked.status).toBe(400);
    expect(await prisma.liabilitySnapshot.count({ where: { liability_id: liability.id } })).toBe(1);
  });
});
