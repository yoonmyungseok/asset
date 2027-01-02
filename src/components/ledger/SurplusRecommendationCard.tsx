'use client';

import type { LedgerSummarySurplusAllocation } from '@/types/api';
import { formatMoney } from '@/lib/utils/format';

interface Props {
  allocation: LedgerSummarySurplusAllocation;
  year: number;
}

const SKIPPED_REASON_LABELS: Record<string, string> = {
  NO_SURPLUS: '잉여금 없음',
  NO_SURPLUS_LEFT: '잉여금 소진',
  NO_SHORTFALL: '목표 충족',
  NO_DATA: '한도 데이터 없음',
  NO_LIMIT_LEFT: '한도 소진',
  NO_RATE: '금리 미입력',
  BELOW_THRESHOLD: '기준 미만',
  NO_BALANCE: '잔액 없음',
  CARD_BALANCE: '카드대금',
};

function formatSkippedReason(reason: string | null): string | null {
  if (!reason) return null;
  return SKIPPED_REASON_LABELS[reason] ?? reason;
}

export default function SurplusRecommendationCard({ allocation, year }: Props) {
  const surplusAmount = Number(allocation.surplus);
  const isSurplus = surplusAmount > 0;
  const isDeficit = surplusAmount < 0;

  const statusBadge = isSurplus
    ? {
        label: '잉여 배분',
        className: 'border-emerald-300 bg-emerald-50 text-green-600',
      }
    : isDeficit
      ? {
          label: '적자 (배분 0원)',
          className: 'border-red-300 bg-red-50 text-red-600',
        }
      : {
          label: '균형 (배분 0원)',
          className: 'border-gray-200 bg-gray-100 text-gray-600',
        };

  const emergencyAllocated = Number(allocation.emergency.allocated);
  const debtsAllocated = Number(allocation.debts.allocated);
  const pensionAllocated = Number(allocation.pension.allocated);
  const isaAllocated = Number(allocation.isa.allocated);
  const generalAllocated = Number(allocation.general.allocated);

  const highInterestThreshold = allocation.high_interest_rate_threshold;
  const emergencyMonths = allocation.emergency_target_months;

  const isCardBalanceItem = (debt: (typeof allocation.debts.items)[number]) =>
    debt.is_card_balance === true || debt.skipped_reason === 'CARD_BALANCE';
  const interestDebts = allocation.debts.items.filter((debt) => !isCardBalanceItem(debt));
  const cardBalances = allocation.debts.items.filter((debt) => isCardBalanceItem(debt));

  return (
    <section
      aria-label="잉여 자금 배분 추천"
      className="mb-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
    >
      {/* 헤더 */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-gray-900">잉여 자금 배분 추천</h2>
            <span
              className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadge.className}`}
            >
              {statusBadge.label}
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-gray-500">
            실소비 기준(수입 − 실소비) 잉여금을 비상금 → 고금리 부채(연 {highInterestThreshold}% 이상)
            {' '}→ 연금 세액공제 → ISA → 일반 투자 순으로 배분합니다.
            일반 카드대금은 결제 예정액이라 고금리 상환 대상에서 제외됩니다.
          </p>
        </div>
        <div className="shrink-0 sm:text-right">
          <span className="mb-0.5 block text-xs text-gray-500">
            {isDeficit ? '실소비 기준 월 적자' : '실소비 기준 월 잉여금'}
          </span>
          <span
            className={`whitespace-nowrap text-xl font-bold tracking-tight tabular-nums sm:text-2xl ${
              isSurplus ? 'text-green-600' : isDeficit ? 'text-red-600' : 'text-gray-700'
            }`}
          >
            {isDeficit ? `-${formatMoney(Math.abs(surplusAmount))}` : formatMoney(allocation.surplus)}
          </span>
        </div>
      </div>

      {!isSurplus && (
        <div className="mt-4 rounded-xl border border-gray-200 bg-gray-50 px-3.5 py-2.5 text-xs leading-relaxed text-gray-600">
          {isDeficit
            ? '이번 달은 실소비 기준 적자여서 전 단계 배분액이 0원입니다. 아래 근거 수치는 현재 보유 비상금·부채·연간 한도 현황입니다.'
            : '이번 달은 실소비 기준 잉여금이 0원이어서 배분할 금액이 없습니다.'}
        </div>
      )}

      {/* 5단계 우선순위 배분 목록 */}
      <ol className="mt-4 flex flex-col gap-2.5">
        {/* 1. 비상금 */}
        <li className="rounded-xl border border-gray-200 bg-gray-50 p-3.5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gray-200 text-[11px] font-bold text-gray-600">
                  1
                </span>
                <span className="text-sm font-semibold text-gray-900">
                  비상금 ({emergencyMonths}개월 목표)
                </span>
                {allocation.emergency.skipped_reason && (
                  <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-500">
                    {formatSkippedReason(allocation.emergency.skipped_reason)}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-gray-500 tabular-nums">
                현재 비상금 {formatMoney(allocation.emergency_fund)} / 목표{' '}
                {formatMoney(allocation.emergency.target)} (월평균 지출{' '}
                {formatMoney(allocation.avg_monthly_expense)} × {emergencyMonths}개월 · 부족분{' '}
                {formatMoney(allocation.emergency.shortfall)})
              </p>
            </div>
            <div className="shrink-0 sm:text-right">
              <span
                className={`whitespace-nowrap text-sm font-bold tabular-nums sm:text-base ${
                  emergencyAllocated > 0 ? 'text-green-600' : 'text-gray-500'
                }`}
              >
                {formatMoney(allocation.emergency.allocated)}
              </span>
            </div>
          </div>
        </li>

        {/* 2. 고금리 부채 */}
        <li className="rounded-xl border border-gray-200 bg-gray-50 p-3.5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gray-200 text-[11px] font-bold text-gray-600">
                  2
                </span>
                <span className="text-sm font-semibold text-gray-900">
                  고금리 부채 상환 (연 {highInterestThreshold}% 이상)
                </span>
                {interestDebts.length === 0 && (
                  <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-500">
                    대상 없음
                  </span>
                )}
              </div>
              {interestDebts.length === 0 ? (
                <p className="mt-1 text-xs text-gray-500">
                  금리가 필요한 활성 부채가 없습니다. 일반 카드대금은 아래에 따로 표시됩니다.
                </p>
              ) : (
                <ul className="mt-2 flex flex-col gap-1.5 border-t border-gray-200 pt-2">
                  {interestDebts.map((debt, idx) => {
                    const debtAlloc = Number(debt.allocated);
                    return (
                      <li
                        key={`${debt.key}-${idx}`}
                        className="flex flex-col gap-1 text-xs sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 flex flex-wrap items-center gap-1.5 text-gray-600">
                          <span className="font-medium text-gray-700">{debt.key}</span>
                          <span className="text-gray-500">·</span>
                          <span className="tabular-nums text-gray-500">
                            잔액 {formatMoney(debt.balance)}
                          </span>
                          <span className="text-gray-500">·</span>
                          <span className="tabular-nums text-gray-500">
                            {debt.annual_rate_percent != null
                              ? `연 ${debt.annual_rate_percent}%`
                              : '금리 미입력'}
                          </span>
                          {debt.skipped_reason && debt.skipped_reason !== 'NO_RATE' && (
                            <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-500">
                              {formatSkippedReason(debt.skipped_reason)}
                            </span>
                          )}
                        </div>
                        <span
                          className={`shrink-0 whitespace-nowrap font-semibold tabular-nums ${
                            debtAlloc > 0 ? 'text-green-600' : 'text-gray-500'
                          }`}
                        >
                          {formatMoney(debt.allocated)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {cardBalances.length > 0 && (
                <div className="mt-2 rounded-lg border border-gray-200 bg-white px-3 py-2.5">
                  <p className="text-xs font-semibold text-gray-700">
                    일반 카드대금 (금리 대상 아님 · {cardBalances.length}건)
                  </p>
                  <ul className="mt-1.5 flex flex-col gap-1.5">
                    {cardBalances.map((debt, idx) => (
                      <li
                        key={`card-${debt.key}-${idx}`}
                        className="flex flex-col gap-0.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 flex flex-wrap items-center gap-1.5 text-gray-600">
                          <span className="font-medium text-gray-700">{debt.key}</span>
                          <span className="text-gray-500">·</span>
                          <span className="tabular-nums text-gray-500">
                            잔액 {formatMoney(debt.balance)}
                          </span>
                        </div>
                        <span className="shrink-0 whitespace-nowrap tabular-nums text-gray-500">
                          결제 예정
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-gray-500">
                    다음 결제일에 납부 예정이라 고금리 상환 대상에서 제외됩니다.
                  </p>
                </div>
              )}
            </div>
            <div className="shrink-0 sm:self-start sm:text-right">
              <span
                className={`whitespace-nowrap text-sm font-bold tabular-nums sm:text-base ${
                  debtsAllocated > 0 ? 'text-green-600' : 'text-gray-500'
                }`}
              >
                {formatMoney(allocation.debts.allocated)}
              </span>
            </div>
          </div>
        </li>

        {/* 3. 연금 세액공제 한도 */}
        <li className="rounded-xl border border-gray-200 bg-gray-50 p-3.5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gray-200 text-[11px] font-bold text-gray-600">
                  3
                </span>
                <span className="text-sm font-semibold text-gray-900">
                  연금 세액공제 한도 (연금저축·IRP)
                </span>
                {allocation.pension.skipped_reason && (
                  <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-500">
                    {formatSkippedReason(allocation.pension.skipped_reason)}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-gray-500 tabular-nums">
                {allocation.pension.remaining == null
                  ? `${year}년 연금저축·IRP 납입 한도 데이터가 없어 건너뜁니다.`
                  : `${year}년 연금 세액공제 잔여 한도 ${formatMoney(allocation.pension.remaining)}`}
              </p>
            </div>
            <div className="shrink-0 sm:text-right">
              <span
                className={`whitespace-nowrap text-sm font-bold tabular-nums sm:text-base ${
                  pensionAllocated > 0 ? 'text-green-600' : 'text-gray-500'
                }`}
              >
                {formatMoney(allocation.pension.allocated)}
              </span>
            </div>
          </div>
        </li>

        {/* 4. ISA 납입 한도 */}
        <li className="rounded-xl border border-gray-200 bg-gray-50 p-3.5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gray-200 text-[11px] font-bold text-gray-600">
                  4
                </span>
                <span className="text-sm font-semibold text-gray-900">ISA 납입 한도</span>
                {allocation.isa.skipped_reason && (
                  <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-500">
                    {formatSkippedReason(allocation.isa.skipped_reason)}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-gray-500 tabular-nums">
                {allocation.isa.remaining == null
                  ? `${year}년 ISA 납입 한도 데이터가 없어 건너뜁니다.`
                  : `${year}년 ISA 잔여 한도 ${formatMoney(allocation.isa.remaining)}`}
              </p>
            </div>
            <div className="shrink-0 sm:text-right">
              <span
                className={`whitespace-nowrap text-sm font-bold tabular-nums sm:text-base ${
                  isaAllocated > 0 ? 'text-green-600' : 'text-gray-500'
                }`}
              >
                {formatMoney(allocation.isa.allocated)}
              </span>
            </div>
          </div>
        </li>

        {/* 5. 일반 투자 */}
        <li className="rounded-xl border border-gray-200 bg-gray-50 p-3.5">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gray-200 text-[11px] font-bold text-gray-600">
                  5
                </span>
                <span className="text-sm font-semibold text-gray-900">일반 투자</span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-gray-500">
                이전 우선순위 단계 충족 후 남은 잉여금 배분
              </p>
            </div>
            <div className="shrink-0 sm:text-right">
              <span
                className={`whitespace-nowrap text-sm font-bold tabular-nums sm:text-base ${
                  generalAllocated > 0 ? 'text-green-600' : 'text-gray-500'
                }`}
              >
                {formatMoney(allocation.general.allocated)}
              </span>
            </div>
          </div>
        </li>
      </ol>

      <p className="mt-3 text-[11px] leading-relaxed text-gray-500">
        ※ 규칙 기반 참고용 시뮬레이션이며 투자자문·매매 권유가 아닙니다.
      </p>
    </section>
  );
}
