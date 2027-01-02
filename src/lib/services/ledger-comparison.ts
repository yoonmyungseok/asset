import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import Decimal from "decimal.js";

import { toDecimal } from "@/lib/decimal";
import { ServiceError } from "@/lib/service-error";
import {
  applySqliteDateRange,
  monthSqliteDateBounds,
} from "@/lib/sqlite-date-filter";

type DbClient = PrismaClient | Prisma.TransactionClient;

export function prevCalendarMonth(year: number, month: number): { year: number; month: number } {
  return month > 1 ? { year, month: month - 1 } : { year: year - 1, month: 12 };
}

export function expenseChangeRate(currentExpense: Decimal, prevExpense: Decimal): Decimal {
  return prevExpense.gt(0)
    ? currentExpense.minus(prevExpense).div(prevExpense).times(100)
    : new Decimal(0);
}

export function incomeChangeRate(currentIncome: Decimal, prevIncome: Decimal): Decimal {
  return prevIncome.gt(0)
    ? currentIncome.minus(prevIncome).div(prevIncome).times(100)
    : new Decimal(0);
}

export type NetExpenseBreakdownInput = {
  grossExpense: Decimal;
  reimbursementOut: Decimal;
  reimbursementIn: Decimal;
};

export type NetExpenseBreakdown = {
  gross_expense: Decimal;
  reimbursement_out_total: Decimal;
  reimbursement_in_total: Decimal;
  /** 반환예정(왕복 대납) 상계 후 실소비에서 차감할 수 있는 순 반환입금 금액 */
  expense_offset: Decimal;
  /** 실소비(결제 총액에서 순 반환입금을 차감, 하한 0원) */
  net_expense: Decimal;
  /** 전월 대납분 정산 등으로 당월 결제 총액을 초과한 미적용 반환입금 */
  unapplied_reimbursement_excess: Decimal;
};

/**
 * 월별 결제 총액과 정산(반환예정·반환입금) 거래로 실소비를 계산한다.
 * 계산식: net_expense = max(0, gross_expense - max(0, reimbursement_in - reimbursement_out))
 * - 현금 왕복 대납(반환예정+반환입금)이 같은 달에 있으면 먼저 상계해 이중 차감을 방지한다.
 * - 원거래 연결 FK가 없는 현행 스키마 기준이며, 월 경계를 넘는 정산으로 초과분이 생기면
 *   실소비 하한을 0원으로 유지하고 unapplied_reimbursement_excess에 남긴다.
 * - 연말정산 카드 공제는 실소비가 아니라 결제 총액(expense) 기준을 그대로 사용한다.
 */
export function computeNetExpenseBreakdown(
  input: NetExpenseBreakdownInput,
): NetExpenseBreakdown {
  const expenseOffset = Decimal.max(
    0,
    input.reimbursementIn.minus(input.reimbursementOut),
  );
  const netExpense = Decimal.max(0, input.grossExpense.minus(expenseOffset));
  const unappliedReimbursementExcess = Decimal.max(
    0,
    expenseOffset.minus(input.grossExpense),
  );

  return {
    gross_expense: input.grossExpense,
    reimbursement_out_total: input.reimbursementOut,
    reimbursement_in_total: input.reimbursementIn,
    expense_offset: expenseOffset,
    net_expense: netExpense,
    unapplied_reimbursement_excess: unappliedReimbursementExcess,
  };
}

/**
 * 지정 월의 지출(결제 총액)·반환예정·반환입금을 집계해 실소비 분해를 반환한다.
 */
export async function aggregateMonthExpenseBreakdown(
  db: DbClient,
  year: number,
  month: number,
): Promise<NetExpenseBreakdown> {
  const { from, to } = monthSqliteDateBounds(year, month);

  const expenseAgg = await db.ledgerTransaction.aggregate({
    where: await applySqliteDateRange(
      { type: "expense", exclude_from_stats: false },
      "ledger_transactions",
      from,
      to,
    ),
    _sum: { amount: true },
  });
  const reimbursementOutAgg = await db.ledgerTransaction.aggregate({
    where: await applySqliteDateRange(
      { type: "reimbursement_out" },
      "ledger_transactions",
      from,
      to,
    ),
    _sum: { amount: true },
  });
  const reimbursementInAgg = await db.ledgerTransaction.aggregate({
    where: await applySqliteDateRange(
      { type: "reimbursement_in" },
      "ledger_transactions",
      from,
      to,
    ),
    _sum: { amount: true },
  });

  return computeNetExpenseBreakdown({
    grossExpense: toDecimal(expenseAgg._sum.amount),
    reimbursementOut: toDecimal(reimbursementOutAgg._sum.amount),
    reimbursementIn: toDecimal(reimbursementInAgg._sum.amount),
  });
}

export async function aggregateMonthLedgerTotals(
  db: DbClient,
  year: number,
  month: number,
): Promise<{ income: Decimal; expense: Decimal }> {
  const { from, to } = monthSqliteDateBounds(year, month);

  const incomeAgg = await db.ledgerTransaction.aggregate({
    where: await applySqliteDateRange({ type: "income" }, "ledger_transactions", from, to),
    _sum: { amount: true },
  });
  const expenseAgg = await db.ledgerTransaction.aggregate({
    where: await applySqliteDateRange(
      { type: "expense", exclude_from_stats: false },
      "ledger_transactions",
      from,
      to,
    ),
    _sum: { amount: true },
  });

  return {
    income: toDecimal(incomeAgg._sum.amount),
    expense: toDecimal(expenseAgg._sum.amount),
  };
}

export type CashflowMonthComparison = {
  prev_month_income: Decimal;
  prev_month_expense: Decimal;
  income_change_rate: Decimal;
  expense_change_rate: Decimal;
};

export async function getCashflowMonthComparison(
  db: DbClient,
  year: number,
  month: number,
  currentIncome: Decimal,
  currentExpense: Decimal,
): Promise<CashflowMonthComparison> {
  const { year: prevYear, month: prevMonth } = prevCalendarMonth(year, month);
  const prevTotals = await aggregateMonthLedgerTotals(db, prevYear, prevMonth);

  return {
    prev_month_income: prevTotals.income,
    prev_month_expense: prevTotals.expense,
    income_change_rate: incomeChangeRate(currentIncome, prevTotals.income).toDecimalPlaces(
      2,
      Decimal.ROUND_HALF_UP,
    ),
    expense_change_rate: expenseChangeRate(currentExpense, prevTotals.expense).toDecimalPlaces(
      2,
      Decimal.ROUND_HALF_UP,
    ),
  };
}

export type SettlementLedgerTransactionInput = {
  id: number;
  /** YYYY-MM-DD, ISO 문자열 또는 Date. 월 판정은 UTC 연·월(문자열은 앞 7자리) 기준이다. */
  transaction_date: string | Date;
  type: string;
  amount: Decimal;
  /** 연결된 원거래 id (`reimbursement_in`만 유효, 미연결은 null/undefined) */
  linked_transaction_id?: number | null;
  /** 카테고리별 집계 키(예: 최상위 카테고리명). 생략 시 카테고리 집계에서 제외된다. */
  category_key?: string | null;
  /** 고정비 여부 (고정비·변동비 gross/net 집계에 사용, 생략 시 false) */
  is_fixed?: boolean;
  /** 지출 통계 제외 여부 (모임카드 등. true이면 지출·카테고리·예산 집계에서 제외) */
  exclude_from_stats?: boolean;
};

export type LinkedSettlementIndex = {
  transactions: readonly SettlementLedgerTransactionInput[];
  txById: Map<number, SettlementLedgerTransactionInput>;
  /** 원거래(`expense`) id별 G1 연결 정산 합계 */
  settlementSumByExpenseId: Map<number, Decimal>;
  /** G2 정산이 1건 이상 연결된 `reimbursement_out` id 집합 (G3 unlinked_out 제외용) */
  repaidOutIds: Set<number>;
  /** 원거래(`reimbursement_out`) id별 G2 연결 회수 합계 */
  repaidSumByOutId: Map<number, Decimal>;
};

export type LinkedExpenseCategoryBreakdown = {
  category_key: string;
  /** 결제 총액 (`type = expense` 합계) */
  gross_amount: Decimal;
  /** 원거래 귀속 연결 정산 차감액 (G1, 원거래별 금액 상한 적용) */
  linked_offset: Decimal;
  /** 카테고리 실소비 (`gross_amount - linked_offset`, 원거래별 하한 0원) */
  net_amount: Decimal;
  /** 결제 총액 기준 비중(%, 소수 둘째 자리) */
  gross_ratio: Decimal;
  /** 카테고리 실소비 합계 기준 비중(%, 소수 둘째 자리) */
  net_ratio: Decimal;
};

export type LinkedNetExpenseBreakdownInput = {
  /** 집계 대상 연도 */
  year: number;
  /** 집계 대상 월 (1~12) */
  month: number;
  /**
   * 대상 월 원거래·이에 연결된 정산(다른 월 입금 포함)·대상 월 미연결 정산을 포함한 거래 목록.
   * 원거래가 목록에 없는 연결 정산(dangling FK)은 G1/G2/G3 어느 쪽에도 오집계하지 않는다.
   * `index`를 전달한 경우 생략할 수 있다.
   */
  transactions?: readonly SettlementLedgerTransactionInput[];
  /** 여러 월·서비스 간 중복 스캔을 피하기 위한 사전 인덱싱 결과 */
  index?: LinkedSettlementIndex;
};

export type LinkedNetExpenseBreakdown = {
  /** 대상 월 결제 총액 (G_M) */
  gross_expense: Decimal;
  /** 대상 월 고정비 결제 총액 */
  fixed_gross_expense: Decimal;
  /** 대상 월 변동비 결제 총액 */
  variable_gross_expense: Decimal;
  /** 대상 월 고정비 연결 정산 차감 후 실부담 합계 (미연결 G3 미차감) */
  fixed_net_expense: Decimal;
  /** 대상 월 변동비 연결 정산 차감 후 실부담 합계 (미연결 G3 미차감) */
  variable_net_expense: Decimal;
  /** 원거래가 대상 월인 지출 연결 정산 원본 합계 (G1) */
  linked_reimbursement_in_total: Decimal;
  /** 원거래가 대상 월인 지출에 실제 적용된 연결 차감액 (L_M, 원거래별 금액 상한 적용) */
  linked_expense_offset: Decimal;
  /** 원거래가 대상 월인 대납 회수 합계 (G2, 실소비 차감 제외) */
  linked_out_repaid_total: Decimal;
  /** 입금일이 대상 월인 미연결 반환입금 합계 (G3 fallback) */
  unlinked_reimbursement_in_total: Decimal;
  /** 출금일이 대상 월이며 연결 정산이 없는 반환예정 합계 (G3 fallback) */
  unlinked_reimbursement_out_total: Decimal;
  /** 미연결 상계 후 차감 가능액 (U_M = max(0, unlinked_in - unlinked_out)) */
  unlinked_reimbursement_offset: Decimal;
  /** 카테고리에 임의 배분하지 않고 월 전체에만 반영한 미연결 차감액 (= U_M) */
  unallocated_reimbursement_offset: Decimal;
  /** 최종 월 실소비 (N_M = max(0, max(0, G_M - L_M) - U_M)) */
  net_expense: Decimal;
  /** 연결 정산 초과분 (정상 검증 시 0원) */
  linked_reimbursement_excess: Decimal;
  /** 미연결 정산 초과분 (G_M - L_M보다 U_M이 큰 부분) */
  unlinked_reimbursement_excess: Decimal;
  /** 총 미적용 초과분 (linked + unlinked, 기존 필드명 호환) */
  unapplied_reimbursement_excess: Decimal;
  /** 카테고리별 결제 총액·연결 차감·실소비 집계 */
  by_category: LinkedExpenseCategoryBreakdown[];
};

function isInYearMonth(value: string | Date, year: number, month: number): boolean {
  if (typeof value === "string") {
    const prefix = `${year}-${String(month).padStart(2, "0")}`;
    return value.slice(0, 7) === prefix;
  }
  return value.getUTCFullYear() === year && value.getUTCMonth() + 1 === month;
}

/**
 * 연결 정산(G1/G2) 매핑을 1회 순회로 인덱싱한다.
 * 여러 월(당월 + 직전 3개월)이나 예산·적자 대응·월 실소비를 함께 집계할 때
 * 이 인덱스를 공유하면 `transactions` 중복 스캔을 피할 수 있다.
 */
export function indexLinkedSettlements(
  transactions: readonly SettlementLedgerTransactionInput[],
): LinkedSettlementIndex {
  const txById = new Map<number, SettlementLedgerTransactionInput>();
  for (const tx of transactions) {
    txById.set(tx.id, tx);
  }

  const settlementSumByExpenseId = new Map<number, Decimal>();
  const repaidOutIds = new Set<number>();
  const repaidSumByOutId = new Map<number, Decimal>();

  for (const tx of transactions) {
    if (tx.type !== "reimbursement_in" || tx.linked_transaction_id == null) {
      continue;
    }
    if (tx.amount.lte(0)) {
      continue;
    }
    const parent = txById.get(tx.linked_transaction_id);
    if (!parent) {
      // 원거래가 목록에 없으면 G1/G2/G3 어디에도 오집계하지 않는다.
      continue;
    }
    if (parent.type === "expense") {
      if (parent.exclude_from_stats) {
        continue;
      }
      const prev = settlementSumByExpenseId.get(parent.id) ?? new Decimal(0);
      settlementSumByExpenseId.set(parent.id, prev.plus(tx.amount));
    } else if (parent.type === "reimbursement_out") {
      repaidOutIds.add(parent.id);
      const prev = repaidSumByOutId.get(parent.id) ?? new Decimal(0);
      repaidSumByOutId.set(parent.id, prev.plus(tx.amount));
    }
  }

  return {
    transactions,
    txById,
    settlementSumByExpenseId,
    repaidOutIds,
    repaidSumByOutId,
  };
}

/**
 * 더치페이 원거래 연결(`linked_transaction_id`) 기준 월별 실소비를 순수 함수로 산출한다.
 * - G1(지출 연결 정산): 원거래(`expense`) 귀속월·카테고리에 직접 차감한다(입금월 무관).
 * - G2(대납 연결 회수): 원거래(`reimbursement_out`) 회수로만 기록하고 실소비 차감에서 제외한다.
 *   G2 정산이 1건 이상 연결된 `reimbursement_out`은 G3 `unlinked_out`에서 제외해 이중 상계를 막는다.
 * - G3(미연결 fallback): 기존 `linked_transaction_id IS NULL` 거래는 현행 `max(0, in - out)` 규칙을 유지한다.
 * - 연말정산 카드 공제(`type = expense` 총액)는 이 함수와 무관하게 결제 총액 기준을 그대로 유지한다.
 */
export function computeLinkedNetExpenseBreakdown(
  input: LinkedNetExpenseBreakdownInput,
): LinkedNetExpenseBreakdown {
  const index = input.index ?? indexLinkedSettlements(input.transactions ?? []);

  let grossExpense = new Decimal(0);
  let fixedGrossExpense = new Decimal(0);
  let variableGrossExpense = new Decimal(0);
  let fixedNetExpense = new Decimal(0);
  let variableNetExpense = new Decimal(0);
  let linkedReimbursementInTotal = new Decimal(0);
  let linkedExpenseOffset = new Decimal(0);
  let linkedOutRepaidTotal = new Decimal(0);
  let linkedExcess = new Decimal(0);
  let unlinkedReimbursementIn = new Decimal(0);
  let unlinkedReimbursementOut = new Decimal(0);

  const categoryTotals = new Map<
    string,
    { gross: Decimal; offset: Decimal; net: Decimal }
  >();

  // 단일 패스로 대상 월 expense(G1·고정/변동비·카테고리), G2 원거래 회수, G3 미연결 fallback을 동시 집계한다.
  for (const tx of index.transactions) {
    if (!isInYearMonth(tx.transaction_date, input.year, input.month)) {
      continue;
    }

    if (tx.type === "expense") {
      if (tx.exclude_from_stats) {
        continue;
      }
      const gross = Decimal.max(0, tx.amount);
      const settled = index.settlementSumByExpenseId.get(tx.id) ?? new Decimal(0);
      const appliedOffset = Decimal.min(gross, settled);
      const netAmount = Decimal.max(0, gross.minus(settled));
      const excess = Decimal.max(0, settled.minus(gross));

      grossExpense = grossExpense.plus(gross);
      if (tx.is_fixed) {
        fixedGrossExpense = fixedGrossExpense.plus(gross);
        fixedNetExpense = fixedNetExpense.plus(netAmount);
      } else {
        variableGrossExpense = variableGrossExpense.plus(gross);
        variableNetExpense = variableNetExpense.plus(netAmount);
      }

      linkedReimbursementInTotal = linkedReimbursementInTotal.plus(settled);
      linkedExpenseOffset = linkedExpenseOffset.plus(appliedOffset);
      linkedExcess = linkedExcess.plus(excess);

      if (tx.category_key) {
        const entry = categoryTotals.get(tx.category_key) ?? {
          gross: new Decimal(0),
          offset: new Decimal(0),
          net: new Decimal(0),
        };
        entry.gross = entry.gross.plus(gross);
        entry.offset = entry.offset.plus(appliedOffset);
        entry.net = entry.net.plus(netAmount);
        categoryTotals.set(tx.category_key, entry);
      }
      continue;
    }

    if (tx.type === "reimbursement_out") {
      const repaid = index.repaidSumByOutId.get(tx.id);
      if (repaid) {
        linkedOutRepaidTotal = linkedOutRepaidTotal.plus(repaid);
      }
      if (
        tx.amount.gt(0) &&
        tx.linked_transaction_id == null &&
        !index.repaidOutIds.has(tx.id)
      ) {
        unlinkedReimbursementOut = unlinkedReimbursementOut.plus(tx.amount);
      }
      continue;
    }

    if (
      tx.type === "reimbursement_in" &&
      tx.amount.gt(0) &&
      tx.linked_transaction_id == null
    ) {
      unlinkedReimbursementIn = unlinkedReimbursementIn.plus(tx.amount);
    }
  }

  const unlinkedExpenseOffset = Decimal.max(
    0,
    unlinkedReimbursementIn.minus(unlinkedReimbursementOut),
  );
  const afterLinkedExpense = Decimal.max(0, grossExpense.minus(linkedExpenseOffset));
  const netExpense = Decimal.max(0, afterLinkedExpense.minus(unlinkedExpenseOffset));
  const unlinkedExcess = Decimal.max(0, unlinkedExpenseOffset.minus(afterLinkedExpense));
  const unappliedExcess = linkedExcess.plus(unlinkedExcess);

  // 도넛 차트 비중 합계 100% 유지를 위해 카테고리 비중 분모는 카테고리 합계를 사용한다.
  let categoryGrossSum = new Decimal(0);
  let categoryNetSum = new Decimal(0);
  for (const entry of categoryTotals.values()) {
    categoryGrossSum = categoryGrossSum.plus(entry.gross);
    categoryNetSum = categoryNetSum.plus(entry.net);
  }

  const byCategory: LinkedExpenseCategoryBreakdown[] = [...categoryTotals.entries()]
    .map(([categoryKey, entry]) => ({
      category_key: categoryKey,
      gross_amount: entry.gross,
      linked_offset: entry.offset,
      net_amount: entry.net,
      gross_ratio: categoryGrossSum.gt(0)
        ? entry.gross.div(categoryGrossSum).times(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        : new Decimal(0),
      net_ratio: categoryNetSum.gt(0)
        ? entry.net.div(categoryNetSum).times(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        : new Decimal(0),
    }))
    .sort((a, b) => {
      const byNet = b.net_amount.comparedTo(a.net_amount);
      if (byNet !== 0) {
        return byNet;
      }
      return a.category_key.localeCompare(b.category_key, "ko");
    });

  return {
    gross_expense: grossExpense,
    fixed_gross_expense: fixedGrossExpense,
    variable_gross_expense: variableGrossExpense,
    fixed_net_expense: fixedNetExpense,
    variable_net_expense: variableNetExpense,
    linked_reimbursement_in_total: linkedReimbursementInTotal,
    linked_expense_offset: linkedExpenseOffset,
    linked_out_repaid_total: linkedOutRepaidTotal,
    unlinked_reimbursement_in_total: unlinkedReimbursementIn,
    unlinked_reimbursement_out_total: unlinkedReimbursementOut,
    unlinked_reimbursement_offset: unlinkedExpenseOffset,
    unallocated_reimbursement_offset: unlinkedExpenseOffset,
    net_expense: netExpense,
    linked_reimbursement_excess: linkedExcess,
    unlinked_reimbursement_excess: unlinkedExcess,
    unapplied_reimbursement_excess: unappliedExcess,
    by_category: byCategory,
  };
}

/** 쿼리 파라미터 `basis`를 파싱한다. 생략 시 기본값 `"gross"`. */
export function parseExpenseBasis(raw: string | null | undefined): "gross" | "net" {
  if (raw == null || raw === "") {
    return "gross";
  }
  if (raw === "gross" || raw === "net") {
    return raw;
  }
  throw new ServiceError(422, "basis는 gross 또는 net이어야 합니다.");
}

/**
 * 지정 연·월 범위(`startYear-startMonth` ~ `endYear-endMonth`)의 원거래·미연결 정산과
 * 그 원거래에 타월 입금으로 연결된 `reimbursement_in`을 한 번에 로드해 순수 함수 입력 형식으로 반환한다.
 * - `category_key`는 항상 최상위 부모 카테고리명(`parent?.name ?? name`)으로 정규화한다.
 * - `is_fixed`와 `toDecimal(amount)`를 단일 지점에서 매핑해 누락을 방지한다.
 */
export async function loadSettlementTransactionsForRange(
  db: DbClient,
  startYear: number,
  startMonth: number,
  endYear: number,
  endMonth: number,
): Promise<SettlementLedgerTransactionInput[]> {
  const { from } = monthSqliteDateBounds(startYear, startMonth);
  const { to } = monthSqliteDateBounds(endYear, endMonth);

  const inRangeRows = await db.ledgerTransaction.findMany({
    where: await applySqliteDateRange(
      {
        OR: [
          { type: "expense", exclude_from_stats: false },
          { type: { in: ["reimbursement_out", "reimbursement_in"] } },
        ],
      },
      "ledger_transactions",
      from,
      to,
    ),
    include: {
      category: { include: { parent: true } },
    },
  });

  const parentIds = inRangeRows
    .filter((row) => row.type === "expense" || row.type === "reimbursement_out")
    .map((row) => row.id);
  const loadedIds = new Set(inRangeRows.map((row) => row.id));

  const crossMonthSettlements =
    parentIds.length > 0
      ? await db.ledgerTransaction.findMany({
          where: {
            type: "reimbursement_in",
            linked_transaction_id: { in: parentIds },
            id: { notIn: [...loadedIds] },
          },
          include: {
            category: { include: { parent: true } },
          },
        })
      : [];

  return [...inRangeRows, ...crossMonthSettlements].map((row) => ({
    id: row.id,
    transaction_date: row.transaction_date,
    type: row.type,
    amount: toDecimal(row.amount),
    linked_transaction_id: row.linked_transaction_id ?? null,
    category_key: row.category.parent?.name ?? row.category.name,
    is_fixed: row.is_fixed,
    exclude_from_stats: row.exclude_from_stats,
  }));
}
