'use client';

import type { LedgerSummaryDeficitResponse } from '@/types/api';
import { formatMoney } from '@/lib/utils/format';

interface Props {
  response: LedgerSummaryDeficitResponse;
  year: number;
  month: number;
}

const SKIPPED_REASON_LABELS: Record<string, string> = {
  NO_DEFICIT: '적자 아님',
  NO_DATA: '예산 데이터 없음',
  NO_VALID_BUDGET: '유효 예산 없음',
  NO_OVERRUN: '초과 없음',
};

function formatSkippedReason(reason: string | null): string | null {
  if (!reason) return null;
  return SKIPPED_REASON_LABELS[reason] ?? reason;
}

export default function DeficitResponseCard({ response, year, month }: Props) {
  const statusBadge = response.is_deficit
    ? {
        label: '적자 대응',
        className: 'border-red-800/50 bg-red-950/50 text-red-400',
      }
    : {
        label: '균형 · 근거만 표시',
        className: 'border-[#333845] bg-[#232630] text-gray-300',
      };

  const fixedRatio = response.fixed_expense.fixed_ratio_percent;

  return (
    <section
      aria-label="적자 대응 추천"
      className="mb-4 rounded-2xl border border-[#262932] bg-[#1c1e24] p-5 shadow-sm"
    >
      {/* 헤더 */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-white">적자 대응 추천</h2>
            <span
              className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${statusBadge.className}`}
            >
              {statusBadge.label}
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-gray-400">
            {year}년 {month}월은 실소비 기준(수입 − 실소비)으로 판정합니다. 예산 초과·3개월
            평균 대비 증가·고정비 비중은 결제 총액 기준 근거 수치입니다.
          </p>
        </div>
        <div className="shrink-0 sm:text-right">
          <span className="mb-0.5 block text-xs text-gray-400">
            {response.is_deficit ? '실소비 기준 월 적자' : '실소비 기준 월 적자 없음'}
          </span>
          <span
            className={`whitespace-nowrap text-xl font-bold tracking-tight tabular-nums sm:text-2xl ${
              response.is_deficit ? 'text-red-400' : 'text-gray-200'
            }`}
          >
            {response.is_deficit
              ? `-${formatMoney(response.deficit)}`
              : formatMoney(response.deficit)}
          </span>
        </div>
      </div>

      {!response.is_deficit && (
        <div className="mt-4 rounded-xl border border-[#2a2e39] bg-[#15171c] px-3.5 py-2.5 text-xs leading-relaxed text-gray-300">
          이번 달은 적자가 아니라서 대응 우선순위를 매기지 않습니다. 아래 근거 수치는
          현재 지출 현황 그대로입니다.
        </div>
      )}

      <ol className="mt-4 flex flex-col gap-2.5">
        {/* 1. 예산 초과 */}
        <li className="rounded-xl border border-[#262932]/80 bg-[#15171c] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#242834] text-[11px] font-bold text-gray-300">
              1
            </span>
            <span className="text-sm font-semibold text-white">예산 초과 항목</span>
            {response.budget_overruns.skipped_reason && (
              <span className="rounded bg-[#232630] px-1.5 py-0.5 text-[11px] font-medium text-gray-400">
                {formatSkippedReason(response.budget_overruns.skipped_reason)}
              </span>
            )}
          </div>
          {response.budget_overruns.items.length === 0 ? (
            <p className="mt-1 text-xs text-gray-400">
              {response.budget_overruns.skipped_reason === 'NO_DATA'
                ? '설정한 월 예산이 없어 건너뜁니다. /ledger/budgets에서 예산을 설정하세요.'
                : '초과한 예산 항목이 없습니다.'}
            </p>
          ) : (
            <ul className="mt-2 flex flex-col gap-1.5 border-t border-[#262932]/70 pt-2">
              {response.budget_overruns.items.map((item) => (
                <li
                  key={item.category_key}
                  className="flex flex-col gap-1 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex flex-wrap items-center gap-1.5 text-gray-300">
                    <span className="font-medium text-gray-200">{item.category_key}</span>
                    <span className="tabular-nums text-gray-400">
                      {formatMoney(item.spent)} / {formatMoney(item.budget)} (
                      {item.usage_rate_percent}%)
                    </span>
                  </div>
                  <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-red-400">
                    +{formatMoney(item.overrun)} 초과
                  </span>
                </li>
              ))}
            </ul>
          )}
        </li>

        {/* 2. 3개월 평균 대비 증가 */}
        <li className="rounded-xl border border-[#262932]/80 bg-[#15171c] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#242834] text-[11px] font-bold text-gray-300">
              2
            </span>
            <span className="text-sm font-semibold text-white">
              직전 3개월 평균 대비 증가 상위 {response.top_increases.top_n}
            </span>
          </div>
          {response.top_increases.items.length === 0 ? (
            <p className="mt-1 text-xs text-gray-400">
              직전 3개월 평균보다 늘어난 카테고리가 없습니다.
            </p>
          ) : (
            <ul className="mt-2 flex flex-col gap-1.5 border-t border-[#262932]/70 pt-2">
              {response.top_increases.items.map((item) => (
                <li
                  key={item.category_key}
                  className="flex flex-col gap-1 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex flex-wrap items-center gap-1.5 text-gray-300">
                    <span className="font-medium text-gray-200">{item.category_key}</span>
                    <span className="tabular-nums text-gray-400">
                      {formatMoney(item.current)} (3개월 평균 {formatMoney(item.avg_3m)})
                    </span>
                    {item.is_new && (
                      <span className="rounded bg-[#232630] px-1.5 py-0.5 text-[11px] text-gray-400">
                        신규 지출
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-gray-200">
                    +{formatMoney(item.delta)}
                    {item.change_rate_percent != null && ` (${item.change_rate_percent}%)`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </li>

        {/* 3. 고정비 비중 */}
        <li className="rounded-xl border border-[#262932]/80 bg-[#15171c] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#242834] text-[11px] font-bold text-gray-300">
              3
            </span>
            <span className="text-sm font-semibold text-white">고정비 비중</span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-gray-400 tabular-nums">
            {fixedRatio == null
              ? '당월 지출이 없어 비중을 계산할 수 없습니다.'
              : `고정비 ${formatMoney(response.fixed_expense.fixed_total)} / 결제 총액 ${formatMoney(response.fixed_expense.gross_expense_total)} (${fixedRatio}%)`}
          </p>
        </li>

        {/* 4. 구독 목록 */}
        <li className="rounded-xl border border-[#262932]/80 bg-[#15171c] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#242834] text-[11px] font-bold text-gray-300">
              4
            </span>
            <span className="text-sm font-semibold text-white">구독 목록</span>
            <span className="rounded bg-[#232630] px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-gray-400">
              월 합계 {formatMoney(response.subscriptions.monthly_total)}
            </span>
          </div>
          {response.subscriptions.items.length === 0 ? (
            <p className="mt-1 text-xs text-gray-400">
              활성 정기 지출 중 문화/구독 항목이 없습니다.
            </p>
          ) : (
            <ul className="mt-2 flex flex-col gap-1.5 border-t border-[#262932]/70 pt-2">
              {response.subscriptions.items.map((item) => (
                <li
                  key={`${item.id}`}
                  className="flex flex-col gap-1 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex flex-wrap items-center gap-1.5 text-gray-300">
                    <span className="font-medium text-gray-200">{item.name}</span>
                    {item.is_annualized && (
                      <span className="rounded bg-[#232630] px-1.5 py-0.5 text-[11px] text-gray-400">
                        연 단위 월 환산
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums text-gray-200">
                    {formatMoney(item.monthly_amount)}/월
                  </span>
                </li>
              ))}
            </ul>
          )}
        </li>
      </ol>

      <p className="mt-3 text-[11px] leading-relaxed text-gray-500">
        ※ 규칙 기반 참고용 시뮬레이션이며 투자자문·매매 권유가 아닙니다.
      </p>
    </section>
  );
}
