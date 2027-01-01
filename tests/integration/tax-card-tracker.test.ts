import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { GET as getLedgerTransactions } from "@/app/api/v1/ledger-transactions/route";
import { PATCH as patchLedgerTransaction } from "@/app/api/v1/ledger-transactions/[transactionId]/route";
import { GET as getSummary } from "@/app/api/v1/ledger-transactions/summary/route";
import { GET as getTracker } from "@/app/api/v1/tax/card-tracker/route";
import { PUT as updateProfile } from "@/app/api/v1/tax/profile/route";
import { prisma } from "@/lib/db";

import { runTaxCardSeed } from "../../prisma/seed";

const YEAR = 2027;

async function findOrCreateCategory(name: string) {
  const existing = await prisma.category.findFirst({ where: { name } });
  if (existing) {
    return existing;
  }
  return prisma.category.create({
    data: { name, type: "expense", sort_order: 0, is_active: true },
  });
}

async function seedLedger() {
  await runTaxCardSeed(prisma);

  // 기본 시드(외식·대중교통·카드 결제수단)가 있으면 재사용한다.
  const food = await findOrCreateCategory("외식");
  const transit = await findOrCreateCategory("대중교통");
  const move = await findOrCreateCategory("이체");
  const payMethod = await prisma.paymentMethod.upsert({
    where: { name: "카드" },
    update: {},
    create: { name: "카드" },
  });
  const credit = await prisma.card.create({
    data: { name: "테스트신용", card_type: "credit" },
  });
  const debit = await prisma.card.create({
    data: { name: "테스트체크", card_type: "debit" },
  });

  const tx = (
    date: string,
    type: string,
    amount: number,
    categoryId: number,
    cardId: number | null,
  ) =>
    prisma.ledgerTransaction.create({
      data: {
        transaction_date: new Date(date),
        type,
        amount,
        category_id: categoryId,
        payment_method_id: payMethod.id,
        card_id: cardId,
      },
    });

  // 신용 1,000만원 → CREDIT, 체크 500만원 → DEBIT_CASH,
  // 대중교통 200만원(신용카드) → 2027년 대중교통 우대 삭제로 CREDIT, 내부이체 → 제외, 수입 → 무시
  await tx(`${YEAR}-03-15T00:00:00.000Z`, "expense", 10_000_000, food.id, credit.id);
  await tx(`${YEAR}-06-20T00:00:00.000Z`, "expense", 5_000_000, food.id, debit.id);
  await tx(`${YEAR}-06-21T00:00:00.000Z`, "expense", 2_000_000, transit.id, credit.id);
  await tx(`${YEAR}-07-01T00:00:00.000Z`, "transfer", 3_000_000, move.id, credit.id);
  await tx(`${YEAR}-07-02T00:00:00.000Z`, "income", 9_000_000, move.id, null);

  await prisma.taxCardRuleYear.update({
    where: { year: YEAR },
    data: { total_salary: 50_000_000 },
  });
}

describe("tax card tracker API", () => {
  it("시작선·유형별 공제액을 계산한다", async () => {
    await seedLedger();

    const res = await getTracker(
      new NextRequest(`http://localhost:4000/api/v1/tax/card-tracker?year=${YEAR}`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      threshold: string;
      eligible_total: string;
      unmapped_total: string;
      over_threshold: string;
      progress_rate: string;
      base_limit: number;
      raw_deduction: string;
      expected_deduction: string;
      scenario: {
        phase: string;
        recommended_payment: string | null;
        remaining_to_threshold: string;
        remaining_deduction_limit: string;
      };
      by_code: { code: string; amount: string; deduction: string }[];
      monthly: { month: number; eligible: string }[];
    };

    // 대상 1,700만원, 시작선 1,250만원, 초과 450만원
    expect(Number(body.threshold)).toBe(12_500_000);
    expect(Number(body.eligible_total)).toBe(17_000_000);
    expect(Number(body.over_threshold)).toBe(4_500_000);
    expect(Number(body.progress_rate)).toBeCloseTo(1.36, 5);
    expect(Number(body.unmapped_total)).toBe(0);

    // 초과분 비례배분: CREDIT 450만×12/17×15% = 476,470, DEBIT 450만×5/17×30% = 397,058
    const byCode = new Map(body.by_code.map((row) => [row.code, row]));
    expect(Number(byCode.get("CREDIT")!.amount)).toBe(12_000_000);
    expect(Number(byCode.get("CREDIT")!.deduction)).toBe(476470);
    expect(Number(byCode.get("DEBIT_CASH")!.deduction)).toBe(397058);
    expect(byCode.has("TRANSIT")).toBe(false);

    // 합계 873,528 < 한도(300만+200만)라 전액 인정
    expect(Number(body.raw_deduction)).toBe(873528);
    expect(Number(body.expected_deduction)).toBe(873528);
    expect(body.base_limit).toBe(3000000);
    expect(body.scenario.phase).toBe("after_threshold");
    expect(body.scenario.recommended_payment).toBe("debit_cash");
    expect(Number(body.scenario.remaining_to_threshold)).toBe(0);
    expect(Number(body.scenario.remaining_deduction_limit)).toBe(5_000_000 - 873_528);

    const byMonth = new Map(body.monthly.map((row) => [row.month, Number(row.eligible)]));
    expect(byMonth.get(3)).toBe(10_000_000);
    expect(byMonth.get(6)).toBe(7_000_000);
    expect(byMonth.get(1)).toBe(0);
  });

  it("기준표가 없으면 404를 반환한다", async () => {
    const res = await getTracker(
      new NextRequest("http://localhost:4000/api/v1/tax/card-tracker?year=2030"),
    );
    expect(res.status).toBe(404);
  });

  it("총급여·자녀 수를 저장(부분 갱신 포함)하고 범위 밖 입력은 422로 거부한다", async () => {
    await runTaxCardSeed(prisma);

    const ok = await updateProfile(
      new NextRequest("http://localhost:4000/api/v1/tax/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year: YEAR, total_salary: 50_000_000 }),
      }),
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ year: YEAR, total_salary: 50_000_000, child_count: 0 });

    // 자녀 수만 부분 갱신해도 기존 total_salary가 유지된다.
    const childOnly = await updateProfile(
      new NextRequest("http://localhost:4000/api/v1/tax/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year: YEAR, child_count: 2 }),
      }),
    );
    expect(childOnly.status).toBe(200);
    expect(await childOnly.json()).toEqual({ year: YEAR, total_salary: 50_000_000, child_count: 2 });

    // 총급여만 갱신해도 기존 child_count가 유지된다.
    const salaryOnly = await updateProfile(
      new NextRequest("http://localhost:4000/api/v1/tax/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year: YEAR, total_salary: 60_000_000 }),
      }),
    );
    expect(salaryOnly.status).toBe(200);
    expect(await salaryOnly.json()).toEqual({ year: YEAR, total_salary: 60_000_000, child_count: 2 });

    for (const invalidBody of [
      { year: YEAR, total_salary: -1 },
      { year: YEAR, child_count: -1 },
      { year: YEAR, child_count: 11 },
      { year: YEAR },
    ]) {
      const bad = await updateProfile(
        new NextRequest("http://localhost:4000/api/v1/tax/profile", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(invalidBody),
        }),
      );
      expect(bad.status).toBe(422);
    }
  });

  it("제외 9종을 집계에서 제외한다(따릉이는 결제수단 기본 매핑)", async () => {
    await runTaxCardSeed(prisma);

    const payMethod = await prisma.paymentMethod.upsert({
      where: { name: "카드" },
      update: {},
      create: { name: "카드" },
    });
    const credit = await prisma.card.create({
      data: { name: "테스트신용2", card_type: "credit" },
    });

    const categoryIds = new Map<string, number>();
    for (const name of [
      "외식",
      "따릉이",
      "월세",
      "보험",
      "카드대금",
      "로또",
      "김포페이충전",
      "반환예정",
      "지방세",
      "세금",
      "코인",
    ]) {
      const category = await findOrCreateCategory(name);
      categoryIds.set(name, category.id);
    }

    const tx = (date: string, amount: number, categoryName: string) =>
      prisma.ledgerTransaction.create({
        data: {
          transaction_date: new Date(date),
          type: "expense",
          amount,
          category_id: categoryIds.get(categoryName)!,
          payment_method_id: payMethod.id,
          card_id: credit.id,
        },
      });

    // 대조군 + 따릉이(신용카드 → CREDIT)는 집계, 나머지 9종은 신용카드 결제라도 제외
    await tx(`${YEAR}-03-10T00:00:00.000Z`, 1_000_000, "외식");
    await tx(`${YEAR}-03-11T00:00:00.000Z`, 500_000, "따릉이");
    for (const name of [
      "월세",
      "보험",
      "카드대금",
      "로또",
      "김포페이충전",
      "반환예정",
      "지방세",
      "세금",
      "코인",
    ]) {
      await tx(`${YEAR}-03-12T00:00:00.000Z`, 100_000, name);
    }

    await prisma.taxCardRuleYear.update({
      where: { year: YEAR },
      data: { total_salary: 50_000_000 },
    });

    const res = await getTracker(
      new NextRequest(`http://localhost:4000/api/v1/tax/card-tracker?year=${YEAR}`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      eligible_total: string;
      unmapped_total: string;
      by_code: { code: string; amount: string }[];
    };

    // 제외 9종(90만원)은 빠지고 외식+따릉이(150만원)만 남는다
    expect(Number(body.eligible_total)).toBe(1_500_000);
    expect(Number(body.unmapped_total)).toBe(0);

    const scenarioCheck = body as {
      scenario: { phase: string; recommended_payment: string | null; remaining_to_threshold: string };
    };
    expect(scenarioCheck.scenario.phase).toBe("before_threshold");
    expect(scenarioCheck.scenario.recommended_payment).toBe("credit");
    expect(Number(scenarioCheck.scenario.remaining_to_threshold)).toBe(11_000_000);

    const byCode = new Map(body.by_code.map((row) => [row.code, Number(row.amount)]));
    expect(byCode.get("CREDIT")).toBe(1_500_000);
    expect(byCode.has("TRANSIT")).toBe(false);
    expect(byCode.has("EXCLUDED")).toBe(false);
  });

  it("동명 잎 카테고리를 전체 경로로 구분한다", async () => {
    const rule = await runTaxCardSeed(prisma);
    // 잎 이름에는 매핑이 없고 경로에만 있는 경우: 경로A/모호만 MARKET
    await prisma.taxDeductionMapping.create({
      data: {
        rule_year_id: rule.id,
        source_kind: "category_path",
        source_value: "경로A/모호",
        deduction_code: "MARKET",
        priority: 40,
        reason: "테스트 경로 분리",
      },
    });

    const payMethod = await prisma.paymentMethod.upsert({
      where: { name: "카드" },
      update: {},
      create: { name: "카드" },
    });
    const credit = await prisma.card.create({
      data: { name: "테스트신용3", card_type: "credit" },
    });

    const parentA = await prisma.category.create({
      data: { name: "경로A", type: "expense", sort_order: 0, is_active: true },
    });
    const parentB = await prisma.category.create({
      data: { name: "경로B", type: "expense", sort_order: 1, is_active: true },
    });
    const childA = await prisma.category.create({
      data: { name: "모호", type: "expense", parent_id: parentA.id, sort_order: 0, is_active: true },
    });
    const childB = await prisma.category.create({
      data: { name: "모호", type: "expense", parent_id: parentB.id, sort_order: 0, is_active: true },
    });

    for (const categoryId of [childA.id, childB.id]) {
      await prisma.ledgerTransaction.create({
        data: {
          transaction_date: new Date(`${YEAR}-04-10T00:00:00.000Z`),
          type: "expense",
          amount: 1_000_000,
          category_id: categoryId,
          payment_method_id: payMethod.id,
          card_id: credit.id,
        },
      });
    }

    await prisma.taxCardRuleYear.update({
      where: { year: YEAR },
      data: { total_salary: 50_000_000 },
    });

    const res = await getTracker(
      new NextRequest(`http://localhost:4000/api/v1/tax/card-tracker?year=${YEAR}`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      eligible_total: string;
      unmapped_total: string;
      by_code: { code: string; amount: string }[];
    };

    // 경로A/모호 100만원은 MARKET, 경로B/모호 100만원은 신용카드 기본 매핑
    expect(Number(body.eligible_total)).toBe(2_000_000);
    expect(Number(body.unmapped_total)).toBe(0);
    const byCode = new Map(body.by_code.map((row) => [row.code, Number(row.amount)]));
    expect(byCode.get("MARKET")).toBe(1_000_000);
    expect(byCode.get("CREDIT")).toBe(1_000_000);
  });

  it("생활/기타와 용돈/기타를 다르게 판정하고 미분류 건수를 집계한다", async () => {
    const rule = await runTaxCardSeed(prisma);
    // 생활/기타만 경로 기준으로 제외한다(잎 이름 '기타' 전체 제외가 아님)
    await prisma.taxDeductionMapping.create({
      data: {
        rule_year_id: rule.id,
        source_kind: "category_path",
        source_value: "생활/기타",
        deduction_code: "EXCLUDED",
        priority: 100,
        reason: "테스트 경로 분리(M1-3)",
      },
    });

    const payMethod = await prisma.paymentMethod.upsert({
      where: { name: "카드" },
      update: {},
      create: { name: "카드" },
    });
    const transferMethod = await prisma.paymentMethod.upsert({
      where: { name: "계좌이체" },
      update: {},
      create: { name: "계좌이체" },
    });
    const credit = await prisma.card.create({
      data: { name: "테스트신용4", card_type: "credit" },
    });

    const makeLeaf = async (parentName: string, type = "expense") => {
      const parent = await prisma.category.create({
        data: { name: parentName, type, sort_order: 0, is_active: true },
      });
      return prisma.category.create({
        data: { name: "기타", type, parent_id: parent.id, sort_order: 0, is_active: true },
      });
    };
    const lifeEtc = await makeLeaf("생활");
    const dateEtc = await makeLeaf("데이트");
    const allowanceEtc = await makeLeaf("용돈", "income");
    const food = await findOrCreateCategory("외식");

    const tx = (
      type: string,
      amount: number,
      categoryId: number,
      paymentMethodId: number,
      cardId: number | null,
    ) =>
      prisma.ledgerTransaction.create({
        data: {
          transaction_date: new Date(`${YEAR}-05-10T00:00:00.000Z`),
          type,
          amount,
          category_id: categoryId,
          payment_method_id: paymentMethodId,
          card_id: cardId,
        },
      });

    await tx("expense", 300_000, lifeEtc.id, payMethod.id, credit.id); // 생활/기타 → 제외
    await tx("expense", 200_000, dateEtc.id, payMethod.id, credit.id); // 데이트/기타 → CREDIT
    await tx("income", 100_000, allowanceEtc.id, transferMethod.id, null); // 용돈/기타(수입) → 집계 제외
    await tx("expense", 50_000, food.id, transferMethod.id, null); // 계좌이체 → 미분류 1건

    await prisma.taxCardRuleYear.update({
      where: { year: YEAR },
      data: { total_salary: 50_000_000 },
    });

    const res = await getTracker(
      new NextRequest(`http://localhost:4000/api/v1/tax/card-tracker?year=${YEAR}`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      eligible_total: string;
      unmapped_total: string;
      unmapped_count: number;
      by_code: { code: string; amount: string }[];
    };

    expect(Number(body.eligible_total)).toBe(200_000);
    expect(Number(body.unmapped_total)).toBe(50_000);
    expect(body.unmapped_count).toBe(1);
    const byCode = new Map(body.by_code.map((row) => [row.code, Number(row.amount)]));
    expect(byCode.get("CREDIT")).toBe(200_000);
    expect(byCode.has("EXCLUDED")).toBe(false);
  });

  it("다른 부모 아래의 동명 잎(월세·대중교통)에 하위 호환 leaf 규칙이 전파되지 않는다", async () => {
    await runTaxCardSeed(prisma);

    const payMethod = await prisma.paymentMethod.upsert({
      where: { name: "카드" },
      update: {},
      create: { name: "카드" },
    });
    const credit = await prisma.card.create({
      data: { name: "테스트신용5", card_type: "credit" },
    });

    const makeChild = async (parentName: string, childName: string) => {
      const parent = await prisma.category.create({
        data: { name: parentName, type: "expense", sort_order: 0, is_active: true },
      });
      return prisma.category.create({
        data: { name: childName, type: "expense", parent_id: parent.id, sort_order: 0, is_active: true },
      });
    };

    const housingRent = await makeChild("주거", "월세");
    const dateRent = await makeChild("데이트", "월세");
    const realTransit = await makeChild("교통", "대중교통");
    const dateTransit = await makeChild("데이트", "대중교통");

    for (const [categoryId, amount] of [
      [housingRent.id, 700_000], // 주거/월세 → EXCLUDED
      [dateRent.id, 100_000], // 데이트/월세 → leaf fallback 차단 → CREDIT
      [realTransit.id, 50_000], // 교통/대중교통 → 2027년 우대 삭제로 CREDIT
      [dateTransit.id, 80_000], // 데이트/대중교통 → leaf fallback 차단 → CREDIT
    ] as const) {
      await prisma.ledgerTransaction.create({
        data: {
          transaction_date: new Date(`${YEAR}-06-15T00:00:00.000Z`),
          type: "expense",
          amount,
          category_id: categoryId,
          payment_method_id: payMethod.id,
          card_id: credit.id,
        },
      });
    }

    await prisma.taxCardRuleYear.update({
      where: { year: YEAR },
      data: { total_salary: 50_000_000 },
    });

    const res = await getTracker(
      new NextRequest(`http://localhost:4000/api/v1/tax/card-tracker?year=${YEAR}`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      eligible_total: string;
      unmapped_total: string;
      unmapped_count: number;
      by_code: { code: string; amount: string }[];
    };

    expect(Number(body.eligible_total)).toBe(230_000);
    expect(Number(body.unmapped_total)).toBe(0);
    expect(body.unmapped_count).toBe(0);
    const byCode = new Map(body.by_code.map((row) => [row.code, Number(row.amount)]));
    expect(byCode.get("CREDIT")).toBe(230_000);
    expect(byCode.has("TRANSIT")).toBe(false);
  });

  it("자녀 수에 따라 기본한도와 예상 공제 상한이 달라지고, 현금영수증 태그로 현금·계좌이체를 집계한다", async () => {
    await runTaxCardSeed(prisma);

    const transferMethod = await prisma.paymentMethod.upsert({
      where: { name: "계좌이체" },
      update: {},
      create: { name: "계좌이체" },
    });
    const cashMethod = await prisma.paymentMethod.upsert({
      where: { name: "현금" },
      update: {},
      create: { name: "현금" },
    });
    const naverPayMethod = await prisma.paymentMethod.upsert({
      where: { name: "네이버페이" },
      update: {},
      create: { name: "네이버페이" },
    });
    const giftCardMethod = await prisma.paymentMethod.upsert({
      where: { name: "상품권" },
      update: {},
      create: { name: "상품권" },
    });
    const localCurrencyMethod = await prisma.paymentMethod.upsert({
      where: { name: "지역화폐" },
      update: {},
      create: { name: "지역화폐" },
    });
    const cardMethod = await prisma.paymentMethod.upsert({
      where: { name: "카드" },
      update: {},
      create: { name: "카드" },
    });
    const credit = await prisma.card.create({
      data: { name: "테스트신용6", card_type: "credit" },
    });
    const food = await findOrCreateCategory("외식");
    const cashReceiptTag = await prisma.tag.upsert({
      where: { name: "현금영수증" },
      update: {},
      create: { name: "현금영수증" },
    });

    const createExpense = async (
      amount: number,
      paymentMethodId: number,
      cardId: number | null,
      withCashReceipt: boolean,
    ) => {
      const created = await prisma.ledgerTransaction.create({
        data: {
          transaction_date: new Date(`${YEAR}-07-10T00:00:00.000Z`),
          type: "expense",
          amount,
          category_id: food.id,
          payment_method_id: paymentMethodId,
          card_id: cardId,
        },
      });
      if (withCashReceipt) {
        await prisma.ledgerTransactionTag.create({
          data: { ledger_transaction_id: created.id, tag_id: cashReceiptTag.id },
        });
      }
    };

    // 계좌이체+현금영수증 2,500만(DEBIT_CASH), 선불 3종+현금영수증 각 10만(총 30만, DEBIT_CASH),
    // 현금+태그없음 10만(미분류), 신용카드+현금영수증 1,000만(CREDIT 유지)
    await createExpense(25_000_000, transferMethod.id, null, true);
    await createExpense(100_000, naverPayMethod.id, null, true);
    await createExpense(100_000, giftCardMethod.id, null, true);
    await createExpense(100_000, localCurrencyMethod.id, null, true);
    await createExpense(100_000, cashMethod.id, null, false);
    await createExpense(10_000_000, cardMethod.id, credit.id, true);

    await prisma.taxCardRuleYear.update({
      where: { year: YEAR },
      data: { total_salary: 50_000_000, child_count: 1 },
    });

    const res1 = await getTracker(
      new NextRequest(`http://localhost:4000/api/v1/tax/card-tracker?year=${YEAR}`),
    );
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as {
      child_count: number;
      base_limit: number;
      base_limit_label: string | null;
      status: string;
      eligible_total: string;
      unmapped_count: number;
      unmapped_total: string;
      by_code: { code: string; amount: string }[];
    };
    expect(body1.child_count).toBe(1);
    expect(body1.base_limit).toBe(3_500_000);
    expect(body1.base_limit_label).toContain("자녀 1명");
    expect(body1.status).toBe("confirmed");
    expect(Number(body1.eligible_total)).toBe(35_300_000);
    expect(body1.unmapped_count).toBe(1);
    expect(Number(body1.unmapped_total)).toBe(100_000);

    const byCode = new Map(body1.by_code.map((row) => [row.code, Number(row.amount)]));
    expect(byCode.get("DEBIT_CASH")).toBe(25_300_000);
    expect(byCode.get("CREDIT")).toBe(10_000_000);

    // 자녀 2명으로 변경하면 기본한도가 400만원으로 상향된다.
    await prisma.taxCardRuleYear.update({
      where: { year: YEAR },
      data: { child_count: 2 },
    });
    const res2 = await getTracker(
      new NextRequest(`http://localhost:4000/api/v1/tax/card-tracker?year=${YEAR}`),
    );
    const body2 = (await res2.json()) as { base_limit: number; expected_deduction: string };
    expect(body2.base_limit).toBe(4_000_000);
    expect(Number(body2.expected_deduction)).toBeLessThanOrEqual(4_000_000 + 2_000_000);
  });

  it("정산 입금(reimbursement_in)은 분석 실소비에서만 차감되고 카드공제는 결제 총액 기준을 유지한다", async () => {
    await runTaxCardSeed(prisma);

    const food = await findOrCreateCategory("외식");
    const reimbursementInCat = await prisma.category.create({
      data: { name: "반환입금", type: "income", is_system: true, sort_order: 998, is_active: true },
    });
    const payMethod = await prisma.paymentMethod.upsert({
      where: { name: "카드" },
      update: {},
      create: { name: "카드" },
    });
    const credit = await prisma.card.create({
      data: { name: "테스트신용", card_type: "credit" },
    });

    await prisma.ledgerTransaction.create({
      data: {
        transaction_date: new Date(`${YEAR}-03-10T00:00:00.000Z`),
        type: "expense",
        amount: 100_000,
        category_id: food.id,
        payment_method_id: payMethod.id,
        card_id: credit.id,
      },
    });
    await prisma.ledgerTransaction.create({
      data: {
        transaction_date: new Date(`${YEAR}-03-12T00:00:00.000Z`),
        type: "reimbursement_in",
        amount: 40_000,
        category_id: reimbursementInCat.id,
      },
    });

    const summaryRes = await getSummary(
      new NextRequest(
        `http://localhost:4000/api/v1/ledger-transactions/summary?year=${YEAR}&month=3&group_by=category`,
      ),
    );
    expect(summaryRes.status).toBe(200);
    const summary = (await summaryRes.json()) as {
      total_expense: string;
      reimbursement_out_total: string;
      reimbursement_in_total: string;
      net_expense: string;
      by_card: { card_id: number; amount: string }[];
    };
    expect(Number(summary.total_expense)).toBe(100_000);
    expect(Number(summary.reimbursement_out_total)).toBe(0);
    expect(Number(summary.reimbursement_in_total)).toBe(40_000);
    expect(Number(summary.net_expense)).toBe(60_000);
    expect(summary.by_card.find((row) => row.card_id === credit.id)?.amount).toBe("100000");

    const trackerRes = await getTracker(
      new NextRequest(`http://localhost:4000/api/v1/tax/card-tracker?year=${YEAR}`),
    );
    expect(trackerRes.status).toBe(200);
    const tracker = (await trackerRes.json()) as {
      eligible_total: string;
      by_code: { code: string; amount: string }[];
    };
    // 연말정산 공제 대상액은 정산 입금 차감 전 결제 총액(100,000원)을 그대로 유지한다.
    expect(Number(tracker.eligible_total)).toBe(100_000);
    expect(tracker.by_code.find((row) => row.code === "CREDIT")?.amount).toBe("100000");
  });

  it("tax_status=unmapped 필터가 미분류 지출만 조회하고 원클릭 태그·미발급확정 처리 시 0건이 된다", async () => {
    await runTaxCardSeed(prisma);

    const food = await findOrCreateCategory("외식");
    const insurance = await findOrCreateCategory("보험");
    const cashMethod = await prisma.paymentMethod.upsert({
      where: { name: "현금" },
      update: {},
      create: { name: "현금" },
    });
    const transferMethod = await prisma.paymentMethod.upsert({
      where: { name: "계좌이체" },
      update: {},
      create: { name: "계좌이체" },
    });
    const cardMethod = await prisma.paymentMethod.upsert({
      where: { name: "카드" },
      update: {},
      create: { name: "카드" },
    });
    const credit = await prisma.card.create({
      data: { name: "테스트신용3", card_type: "credit" },
    });

    // 1) 미분류 2건: 현금 지출(태그 없음), 계좌이체 지출(태그 없음)
    const cashTx = await prisma.ledgerTransaction.create({
      data: {
        transaction_date: new Date(`${YEAR}-02-10T00:00:00.000Z`),
        type: "expense",
        amount: 25_000,
        category_id: food.id,
        payment_method_id: cashMethod.id,
        merchant: "동네식당",
      },
    });
    const transferTx = await prisma.ledgerTransaction.create({
      data: {
        transaction_date: new Date(`${YEAR}-04-15T00:00:00.000Z`),
        type: "expense",
        amount: 40_000,
        category_id: food.id,
        payment_method_id: transferMethod.id,
        merchant: "모임회비",
      },
    });
    // 2) 미분류 아님: 신용카드 지출, 제외 카테고리(보험) 현금 지출
    const cardTx = await prisma.ledgerTransaction.create({
      data: {
        transaction_date: new Date(`${YEAR}-03-01T00:00:00.000Z`),
        type: "expense",
        amount: 100_000,
        category_id: food.id,
        payment_method_id: cardMethod.id,
        card_id: credit.id,
      },
    });
    await prisma.ledgerTransaction.create({
      data: {
        transaction_date: new Date(`${YEAR}-03-02T00:00:00.000Z`),
        type: "expense",
        amount: 50_000,
        category_id: insurance.id,
        payment_method_id: cashMethod.id,
      },
    });

    // 미분류 필터 조회: 연도 전체에서 cashTx, transferTx 2건만 나와야 한다.
    const listBeforeRes = await getLedgerTransactions(
      new NextRequest(
        `http://localhost:4000/api/v1/ledger-transactions?tax_status=unmapped&tax_year=${YEAR}`,
      ),
    );
    expect(listBeforeRes.status).toBe(200);
    const listBefore = (await listBeforeRes.json()) as {
      total: number;
      items: Array<{ id: number }>;
    };
    expect(listBefore.total).toBe(2);
    expect(listBefore.items.map((item) => item.id).sort()).toEqual(
      [cashTx.id, transferTx.id].sort(),
    );

    // 잘못된 tax_status는 400으로 거부한다.
    const badRes = await getLedgerTransactions(
      new NextRequest(
        `http://localhost:4000/api/v1/ledger-transactions?tax_status=invalid&tax_year=${YEAR}`,
      ),
    );
    expect(badRes.status).toBe(400);

    // cashTx는 #현금영수증, transferTx는 #미발급확정으로 원클릭 처리한다.
    const patchCashRes = await patchLedgerTransaction(
      new NextRequest(`http://localhost:4000/api/v1/ledger-transactions/${cashTx.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag_names: ["현금영수증"] }),
      }),
      { params: Promise.resolve({ transactionId: String(cashTx.id) }) },
    );
    expect(patchCashRes.status).toBe(200);

    const patchTransferRes = await patchLedgerTransaction(
      new NextRequest(`http://localhost:4000/api/v1/ledger-transactions/${transferTx.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag_names: ["미발급확정"] }),
      }),
      { params: Promise.resolve({ transactionId: String(transferTx.id) }) },
    );
    expect(patchTransferRes.status).toBe(200);

    // 카드 거래에 실수로 #미발급확정이 들어가도 카드 공제(CREDIT)가 덮어씌워지지 않는다.
    const patchCardRes = await patchLedgerTransaction(
      new NextRequest(`http://localhost:4000/api/v1/ledger-transactions/${cardTx.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag_names: ["미발급확정"] }),
      }),
      { params: Promise.resolve({ transactionId: String(cardTx.id) }) },
    );
    expect(patchCardRes.status).toBe(200);

    // 처리 후 미분류 목록은 0건, 트래커도 unmapped_count=0·DEBIT_CASH=25,000·CREDIT=100,000이어야 한다.
    const listAfterRes = await getLedgerTransactions(
      new NextRequest(
        `http://localhost:4000/api/v1/ledger-transactions?tax_status=unmapped&tax_year=${YEAR}`,
      ),
    );
    expect(listAfterRes.status).toBe(200);
    const listAfter = (await listAfterRes.json()) as { total: number; items: unknown[] };
    expect(listAfter.total).toBe(0);
    expect(listAfter.items).toHaveLength(0);

    const trackerAfterRes = await getTracker(
      new NextRequest(`http://localhost:4000/api/v1/tax/card-tracker?year=${YEAR}`),
    );
    expect(trackerAfterRes.status).toBe(200);
    const trackerAfter = (await trackerAfterRes.json()) as {
      unmapped_count: number;
      unmapped_total: string;
      eligible_total: string;
      by_code: Array<{ code: string; amount: string }>;
    };
    expect(trackerAfter.unmapped_count).toBe(0);
    expect(Number(trackerAfter.unmapped_total)).toBe(0);
    expect(Number(trackerAfter.eligible_total)).toBe(125_000);
    expect(trackerAfter.by_code.find((row) => row.code === "DEBIT_CASH")?.amount).toBe("25000");
    expect(trackerAfter.by_code.find((row) => row.code === "CREDIT")?.amount).toBe("100000");
  });
});
