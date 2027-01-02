import type { LedgerTransaction, RecurringItem } from '@/types/api';

/** 가계부 시스템 비소비성 카테고리명 (클라이언트·서버 공용) */
export const INTERNAL_TRANSFER_CATEGORY_NAME = '내부이체';
export const REIMBURSEMENT_OUT_CATEGORY_NAME = '반환예정';
export const REIMBURSEMENT_IN_CATEGORY_NAME = '반환입금';

/** 월 예산 대상에서 제외하는 비소비성 시스템 지출 카테고리명 */
export const BUDGET_EXCLUDED_CATEGORY_NAMES: readonly string[] = [
  INTERNAL_TRANSFER_CATEGORY_NAME,
  REIMBURSEMENT_OUT_CATEGORY_NAME,
];

const BUDGET_EXCLUDED_CATEGORY_NAME_SET = new Set<string>(BUDGET_EXCLUDED_CATEGORY_NAMES);

/** 월 예산을 설정·표시할 수 있는 최상위 실지출 활성 카테고리인지 판별한다. */
export function isBudgetableCategory(category: {
  parent_id: number | null;
  type: string;
  is_active: boolean;
  name: string;
}): boolean {
  return (
    category.parent_id === null &&
    category.type === 'expense' &&
    category.is_active &&
    !BUDGET_EXCLUDED_CATEGORY_NAME_SET.has(category.name)
  );
}

export interface DailyTotal {
  income: number;
  expense: number;
  transactions: LedgerTransaction[];
}

function toDateKey(transactionDate: string): string {
  return transactionDate.slice(0, 10);
}

export function aggregateDailyTotals(transactions: LedgerTransaction[]): Record<string, DailyTotal> {
  return transactions.reduce<Record<string, DailyTotal>>((acc, tx) => {
    const dateKey = toDateKey(tx.transaction_date);
    const day = acc[dateKey] ?? { income: 0, expense: 0, transactions: [] };
    day.transactions.push(tx);
    // 반환예정 이체·반환입금과 지출 제외(모임카드 등) 거래는 일별 지출·수입 합계에서 제외한다.
    if (tx.type === 'income') day.income += Number(tx.amount);
    else if (tx.type === 'expense' && !tx.exclude_from_stats) day.expense += Number(tx.amount);
    acc[dateKey] = day;
    return acc;
  }, {});
}

export function buildCalendarDays(year: number, month: number): (number | null)[] {
  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const lastDay = new Date(year, month, 0).getDate();
  const cells: (number | null)[] = Array(firstWeekday).fill(null);
  for (let day = 1; day <= lastDay; day += 1) cells.push(day);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

export function formatRecurringDay(dayOfMonth: number): string {
  return `매월 ${dayOfMonth}일`;
}

export function sortRecurringItems(items: RecurringItem[]): RecurringItem[] {
  return [...items].sort((a, b) => a.day_of_month - b.day_of_month || a.id - b.id);
}

export function formatRecurringCategory(item: RecurringItem): string {
  const { category } = item;
  return category.parent_name ? `${category.parent_name} › ${category.name}` : category.name;
}

export function formatRecurringPayment(item: RecurringItem): string {
  if (item.type === 'transfer') {
    if (item.account_name && item.to_account_name) {
      return `${item.account_name} → ${item.to_account_name}`;
    }
    if (item.account_name) return `${item.account_name} →`;
    if (item.to_account_name) return `→ ${item.to_account_name}`;
    return '내 계좌 간 이체';
  }
  if (!item.payment_method) return '—';
  const { name } = item.payment_method;
  if (name === '카드' && item.card) return `카드 · ${item.card.name}`;
  if (name === '계좌이체') {
    if (item.account_name) return `계좌이체 · ${item.account_name}`;
    return '계좌이체';
  }
  return name;
}

export function formatRecurringItemLabel(item: RecurringItem): string {
  const detail = item.merchant || item.memo;
  if (item.type === 'transfer') {
    return detail || '내 계좌 간 이체';
  }
  const category = formatRecurringCategory(item);
  return detail ? `${category} (${detail})` : category;
}

export function sumRecurringTotals(items: RecurringItem[]): {
  income: number;
  expense: number;
  transfer: number;
} {
  return items.reduce(
    (acc, item) => {
      if (!item.is_active) return acc;
      const amount = Number(item.amount);
      if (item.type === 'income') acc.income += amount;
      else if (item.type === 'expense') acc.expense += amount;
      else if (item.type === 'transfer') acc.transfer += amount;
      return acc;
    },
    { income: 0, expense: 0, transfer: 0 },
  );
}
