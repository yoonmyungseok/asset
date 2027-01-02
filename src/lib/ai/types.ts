/**
 * Gemini API(무료 티어) 비식별 자산 AI 분석용 데이터 계약 타입 (Phase G1).
 *
 * G0-1 확정 규칙:
 * - 총급여: 원값 그대로 포함
 * - 보유 종목: 종목코드(symbol)·종목명(name) 포함
 * - 구독 항목: 카테고리 월 합계만 포함 (개별 구독명 미포함)
 * - 금지 6대 항목(계좌번호·주민번호·실명·금융사·비밀번호/키·거래 적요/메모)은
 *   타입 정의 단계부터 원천 배제한다.
 */

export type AiReportType = "monthly" | "weekly" | "portfolio" | "tax";

export type SanitizedAccountSummary = {
  /** 유형 코드 + 순번 별칭 (예: "DC_PENSION #1", "ISA #1") */
  alias: string;
  account_type_code: string;
  category: string;
  total_value: string;
  cash_balance: string;
  ratio_percent: string;
};

export type SanitizedHoldingItem = {
  account_alias: string;
  account_type_code: string;
  asset_class: string;
  symbol: string;
  name: string;
  market_value: string;
  cost_basis: string;
  profit_loss: string;
  profit_rate_percent: string | null;
  weight_in_account_percent: string | null;
  /** 만기월 (YYYY-MM). 원문 metadata_json 대신 정제된 만기월만 포함 */
  maturity_month: string | null;
};

export type SanitizedDriftItem = {
  account_alias: string;
  account_type_code: string;
  target_weight_percent: string;
  tolerance_band_percent: string;
  current_weight_percent: string | null;
  drift_pp: string | null;
  is_out_of_band: boolean | null;
  risky_ratio_percent: string | null;
  risk_breach_70: boolean | null;
  limit_remaining: string | null;
  isa_maturity_month: string | null;
};

export type SanitizedPortfolioSection = {
  holdings_count: number;
  holdings: SanitizedHoldingItem[];
  target_allocation_balanced: boolean | null;
  target_allocation_total_percent: string | null;
  drift_total_value: string;
  out_of_band_count: number;
  risk_breach_count: number;
  drift_items: SanitizedDriftItem[];
};

export type SanitizedMonthlyCashflowPoint = {
  year: number;
  month: number;
  income: string;
  gross_expense: string;
  net_expense: string;
  net_cashflow: string;
  top_categories: Array<{
    category: string;
    amount: string;
  }>;
};

export type SanitizedBudgetPerformance = {
  category: string;
  budget: string;
  spent: string;
  usage_rate_percent: string | null;
  overrun: string;
  is_overrun: boolean;
};

export type SanitizedCashflowSection = {
  year: number;
  month: number;
  income: string;
  gross_expense: string;
  net_expense: string;
  net_cashflow: string;
  prev_month_income_change_rate: string | null;
  prev_month_expense_change_rate: string | null;
  savings_rate_percent: string | null;
  emergency_months: string | null;
  is_deficit: boolean;
  deficit: string;
  surplus: string;
  fixed_ratio_percent: string | null;
  /** G0-1 확정: 개별 구독명 없이 월 합계와 건수만 포함 */
  subscription_monthly_total: string;
  subscription_count: number;
  budgets: SanitizedBudgetPerformance[];
  top_increases: Array<{
    category: string;
    current: string;
    avg_3m: string;
    delta: string;
    change_rate_percent: string | null;
    is_new: boolean;
  }>;
  surplus_allocation: {
    emergency_allocated: string;
    debts_allocated: string;
    /** 일반 카드대금(CARD_BALANCE) 잔액 합계 — 카드 이름·식별자 없이 건수·합계만 포함 */
    card_balance_total: string;
    card_balance_count: number;
    pension_allocated: string;
    isa_allocated: string;
    general_allocated: string;
  };
  recent_months: SanitizedMonthlyCashflowPoint[];
};

export type SanitizedLiabilityItem = {
  /** 유형 + 순번 별칭 (예: "신용카드 부채 #1") */
  alias: string;
  type: string;
  current_balance: string;
  interest_rate_percent: string | null;
  active_installments: Array<{
    remaining_amount: string;
    remaining_months: number;
    total_months: number;
  }>;
};

export type SanitizedCardSummary = {
  /** 유형 + 순번 별칭 (예: "신용카드 #1") */
  alias: string;
  card_type: string;
  month_spent: string;
  benefits: Array<{
    category: string;
    benefit_type: string;
    rate_or_amount: string;
    monthly_limit: string | null;
    min_spending: number | null;
  }>;
};

export type SanitizedTaxSection = {
  year: number;
  /** G0-1 확정: 총급여 원값 그대로 포함 (미입력 시 null) */
  total_salary: number | null;
  child_count: number;
  threshold_amount: string | null;
  total_eligible_spending: string;
  remaining_to_threshold: string | null;
  expected_deduction: string | null;
  unmapped_count: number;
  unmapped_total: string;
  scenario_phase: string | null;
  recommended_payment: string | null;
  estimated_total_saving: string | null;
  pension_contributed_so_far: string | null;
  irp_contributed_so_far: string | null;
  productive_isa_contributed_so_far: string | null;
  year_end_checklist: Array<{
    code: string;
    severity: string;
    title: string;
    remaining: string | null;
  }>;
};

export type SanitizedPreviousReportSummary = {
  period_key: string;
  headline: string;
  health_signals: Array<{
    domain: string;
    status: string;
    summary: string;
  }>;
  action_items: Array<{
    priority: number;
    category: string;
    title: string;
  }>;
};

export type SanitizedAssetReportPayload = {
  schema_version: "1.0";
  report_type: AiReportType;
  period: {
    year: number;
    month: number;
    as_of_date: string;
  };
  overview: {
    total_assets: string;
    total_liabilities: string;
    net_worth: string;
    investment_total: string;
    cash_total: string;
    investment_ratio_percent: string;
    cash_ratio_percent: string;
    debt_ratio_percent: string | null;
    net_worth_delta_amount: string | null;
    net_worth_delta_rate: string | null;
  };
  accounts: SanitizedAccountSummary[];
  cashflow?: SanitizedCashflowSection;
  monthly_comparison?: import("@/lib/ai/monthly-comparison").MonthlyComparison | null;
  portfolio?: SanitizedPortfolioSection;
  liabilities?: SanitizedLiabilityItem[];
  cards?: SanitizedCardSummary[];
  tax?: SanitizedTaxSection;
  /** Phase G5-2: 직전 캐시 리포트에서 비식별 재검증 후 추출한 요약·체크리스트 */
  prev_summary?: SanitizedPreviousReportSummary;
};
