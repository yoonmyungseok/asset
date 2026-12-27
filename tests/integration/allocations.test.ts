import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import {
  DELETE as deleteAllocation,
  PATCH as updateAllocation,
} from "@/app/api/v1/allocations/[allocationId]/route";
import {
  GET as listAllocations,
  POST as upsertAllocation,
} from "@/app/api/v1/allocations/route";
import { prisma } from "@/lib/db";
import { getAccountTypeId } from "../helpers/seed-ids";

function postJson(body: unknown) {
  return new NextRequest("http://localhost:4000/api/v1/allocations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function patchJson(id: number, body: unknown) {
  return new NextRequest(`http://localhost:4000/api/v1/allocations/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function deleteReq(id: number) {
  return new NextRequest(`http://localhost:4000/api/v1/allocations/${id}`, {
    method: "DELETE",
  });
}

async function createAccount(name: string, active = true) {
  const typeId = await getAccountTypeId("BROKERAGE");
  return prisma.account.create({
    data: { account_type_id: typeId, name, cash_balance: 0, is_active: active },
  });
}

describe("allocations API (M4-2)", () => {
  it("upsert 후 합계 100%이면 is_balanced가 true다", async () => {
    const first = await createAccount("목표 ISA");
    const second = await createAccount("목표 연금");

    const firstRes = await upsertAllocation(
      postJson({
        account_id: first.id,
        target_weight_percent: 60,
        tolerance_band_percent: 5,
      }),
    );
    expect(firstRes.status).toBe(200);

    const secondRes = await upsertAllocation(
      postJson({
        account_id: second.id,
        target_weight_percent: 40,
        tolerance_band_percent: 5,
      }),
    );
    expect(secondRes.status).toBe(200);

    const listRes = await listAllocations();
    expect(listRes.status).toBe(200);
    const summary = (await listRes.json()) as {
      items: Array<{ account_name: string; target_weight_percent: string }>;
      total_weight_percent: string;
      is_balanced: boolean;
      unbalanced_by: string;
    };
    expect(summary.total_weight_percent).toBe("100");
    expect(summary.is_balanced).toBe(true);
    expect(summary.unbalanced_by).toBe("0");
    expect(summary.items.map((item) => item.account_name)).toEqual([
      "목표 ISA",
      "목표 연금",
    ]);
  });

  it("같은 계좌에 다시 POST하면 행이 늘지 않고 값이 갱신된다", async () => {
    const account = await createAccount("갱신 계좌");
    await upsertAllocation(
      postJson({
        account_id: account.id,
        target_weight_percent: 30,
        tolerance_band_percent: 5,
      }),
    );
    const again = await upsertAllocation(
      postJson({
        account_id: account.id,
        target_weight_percent: 70,
        tolerance_band_percent: 10,
      }),
    );
    expect(again.status).toBe(200);
    const body = (await again.json()) as {
      target_weight_percent: string;
      tolerance_band_percent: string;
    };
    expect(body.target_weight_percent).toBe("70");
    expect(body.tolerance_band_percent).toBe("10");
    expect(await prisma.accountTargetAllocation.count()).toBe(1);
  });

  it("존재하지 않는 계좌는 404, 비활성 계좌·범위 밖 수치는 422로 거부된다", async () => {
    const missing = await upsertAllocation(
      postJson({
        account_id: 999999,
        target_weight_percent: 50,
        tolerance_band_percent: 5,
      }),
    );
    expect(missing.status).toBe(404);

    const inactive = await createAccount("비활성 계좌", false);
    const inactiveRes = await upsertAllocation(
      postJson({
        account_id: inactive.id,
        target_weight_percent: 50,
        tolerance_band_percent: 5,
      }),
    );
    expect(inactiveRes.status).toBe(422);

    const active = await createAccount("범위 계좌");
    const overRes = await upsertAllocation(
      postJson({
        account_id: active.id,
        target_weight_percent: 100.01,
        tolerance_band_percent: 5,
      }),
    );
    expect(overRes.status).toBe(422);

    const bandRes = await upsertAllocation(
      postJson({
        account_id: active.id,
        target_weight_percent: 50,
        tolerance_band_percent: -1,
      }),
    );
    expect(bandRes.status).toBe(422);
  });

  it("PATCH 수정·DELETE 삭제와 404 처리가 동작한다", async () => {
    const account = await createAccount("수정 계좌");
    const created = (await (
      await upsertAllocation(
        postJson({
          account_id: account.id,
          target_weight_percent: 25,
          tolerance_band_percent: 5,
        }),
      )
    ).json()) as { id: number };

    const patched = await updateAllocation(
      patchJson(created.id, {
        target_weight_percent: 35,
        tolerance_band_percent: 7,
      }),
      { params: Promise.resolve({ allocationId: String(created.id) }) },
    );
    expect(patched.status).toBe(200);
    expect(
      ((await patched.json()) as { target_weight_percent: string })
        .target_weight_percent,
    ).toBe("35");

    const missing = await updateAllocation(
      patchJson(999999, {
        target_weight_percent: 35,
        tolerance_band_percent: 7,
      }),
      { params: Promise.resolve({ allocationId: "999999" }) },
    );
    expect(missing.status).toBe(404);

    const deleted = await deleteAllocation(deleteReq(created.id), {
      params: Promise.resolve({ allocationId: String(created.id) }),
    });
    expect(deleted.status).toBe(204);
    expect(await prisma.accountTargetAllocation.count()).toBe(0);
  });
});
