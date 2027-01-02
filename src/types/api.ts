export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface InstitutionGroup {
  category: string;
  label: string;
  institutions: string[];
}

export interface AccountType {
  id: number;
  code: string;
  name: string;
  category: string;
  supports_holdings: boolean;
  supports_contribution_limit: boolean;
  sort_order: number;
  is_system: boolean;
}

export interface AccountSummary {
  holdings_count: number;
  holdings_value: string;
  total_value: string;
}

export interface Account {
  id: number;
  account_type_id: number;
  account_type?: { id: number; code: string; name: string; category: string; supports_holdings?: boolean };
  name: string;
  institution: string | null;
  cash_balance: string;
  metadata: Record<string, unknown>;
  is_active: boolean;
  summary?: AccountSummary;
}

export interface MarketSearchItem {
  symbol: string;
  name: string;
}

export interface MarketQuote {
  symbol: string;
  name: string | null;
  price: string;
  currency: string;
  updated_at: string | null;
}

export interface Holding {
  id: number;
  account_id: number;
  account_name?: string;
  asset_class: string;
  symbol: string;
  name: string;
  quantity: string;
  avg_cost_price: string;
  manual_price: string | null;
  last_market_price: string | null;
  last_price_updated_at: string | null;
  current_price: string;
  market_value: string;
  cost_basis: string;
  profit_loss: string;
  profit_loss_rate: string;
  interest_rate: string | null;
  start_date: string | null;
  maturity_date: string | null;
  accrued_interest: string | null;
}

export interface InvestmentTransaction {
  id: number;
  account_id: number;
  holding_id: number | null;
  holding_name?: string | null;
  holding_symbol?: string | null;
  type: string;
  transaction_date: string;
  quantity: string | null;
  price: string | null;
  amount: string;
  fee: string;
  tax: string;
  memo: string | null;
}

export interface AccountLimit {
  id: number;
  account_id: number;
  account_name?: string;
  year: number;
  contribution_limit: string;
  contributed_amount: string;
  remaining_amount: string;
  usage_rate: string;
}

export interface CategoryChild {
  id: number;
  name: string;
  parent_id: number | null;
  type: string;
  sort_order: number;
  is_system: boolean;
  is_active: boolean;
}

export interface CategoryTree {
  id: number;
  name: string;
  type: string;
  parent_id: number | null;
  sort_order: number;
  is_system: boolean;
  is_active: boolean;
  children: CategoryChild[];
}

export interface PaymentMethod {
  id: number;
  name: string;
  is_system: boolean;
}

export type CardBenefitType = 'discount' | 'cashback' | 'point' | 'other';

export interface CardBenefit {
  id: number;
  card_id: number;
  category: string;
  title: string;
  benefit_type: CardBenefitType;
  rate_or_amount: string;
  monthly_limit: string | null;
  min_spending: number | null;
  condition_text: string | null;
  is_active: boolean;
  sort_order: number;
}

export interface Card {
  id: number;
  name: string;
  card_type: 'debit' | 'credit';
  is_group_card?: boolean;
  institution: string | null;
  last_four: string | null;
  linked_account_id: number | null;
  linked_account_name: string | null;
  linked_liability_id: number | null;
  linked_liability_name: string | null;
  settlement_account_id: number | null;
  settlement_account_name: string | null;
  is_active: boolean;
  benefits?: CardBenefit[];
}

export type ExpenseBasis = 'gross' | 'net';

export interface LinkedTransactionSummary {
  id: number;
  transaction_date: string;
  type: 'income' | 'expense' | 'transfer' | 'reimbursement_out' | 'reimbursement_in' | 'card_bill_payment';
  amount: string;
  category: { id: number; name: string; parent_name: string | null };
  merchant: string | null;
  memo: string | null;
}

export interface LedgerTransaction {
  id: number;
  transaction_date: string;
  type: 'income' | 'expense' | 'transfer' | 'reimbursement_out' | 'reimbursement_in' | 'card_bill_payment';
  amount: string;
  category: { id: number; name: string; parent_name: string | null };
  payment_method: { id: number; name: string } | null;
  account_id: number | null;
  to_account_id: number | null;
  account_name: string | null;
  to_account_name: string | null;
  card: { id: number; name: string; card_type: string; is_group_card?: boolean; institution: string | null; last_four: string | null } | null;
  linked_transaction_id?: number | null;
  linked_transaction_summary?: LinkedTransactionSummary | null;
  settled_amount?: string;
  settlement_count?: number;
  net_amount?: string;
  merchant: string | null;
  memo: string | null;
  is_fixed: boolean;
  exclude_from_stats?: boolean;
  tags: string[];
}

export interface LedgerSummarySurplusAllocation {
  surplus: string;
  emergency_target_months: number;
  high_interest_rate_threshold: string;
  emergency_fund: string;
  avg_monthly_expense: string;
  emergency: {
    target: string;
    shortfall: string;
    allocated: string;
    skipped_reason: string | null;
  };
  debts: {
    allocated: string;
    items: {
      key: string;
      balance: string;
      annual_rate_percent: string | null;
      allocated: string;
      skipped_reason: string | null;
      is_card_balance: boolean;
    }[];
  };
  pension: {
    remaining: string | null;
    allocated: string;
    skipped_reason: string | null;
  };
  isa: {
    remaining: string | null;
    allocated: string;
    skipped_reason: string | null;
  };
  general: {
    allocated: string;
  };
}

export interface LedgerSummary {
  period: { year: number; month: number };
  basis?: ExpenseBasis;
  total_income: string;
  total_expense: string;
  reimbursement_out_total: string;
  reimbursement_in_total: string;
  linked_reimbursement_in_total?: string;
  linked_out_repaid_total?: string;
  unlinked_reimbursement_offset?: string;
  unallocated_reimbursement_offset?: string;
  net_expense: string;
  net_cashflow: string;
  net_expense_cashflow?: string;
  by_category: {
    category_id: number;
    category_name: string;
    parent_name: string | null;
    amount: string;
    ratio: string;
  }[];
  by_category_net?: {
    category_id: number;
    category_name: string;
    parent_name: string | null;
    amount: string;
    ratio: string;
  }[];
  by_card: {
    card_id: number;
    card_name: string;
    card_type: string;
    institution: string | null;
    last_four: string | null;
    amount: string;
    ratio: string;
  }[];
  comparison: {
    prev_month_expense: string;
    expense_change_rate: string;
  } | null;
  surplus_allocation?: LedgerSummarySurplusAllocation;
  deficit_response?: LedgerSummaryDeficitResponse;
}

export interface LedgerSummaryDeficitResponse {
  is_deficit: boolean;
  deficit: string;
  skipped_reason: string | null;
  budget_overruns: {
    items: {
      category_key: string;
      budget: string;
      spent: string;
      overrun: string;
      usage_rate_percent: string;
    }[];
    skipped_invalid_count: number;
    skipped_reason: string | null;
  };
  top_increases: {
    top_n: number;
    items: {
      category_key: string;
      current: string;
      avg_3m: string;
      delta: string;
      change_rate_percent: string | null;
      is_new: boolean;
    }[];
  };
  fixed_expense: {
    fixed_total: string;
    variable_total: string;
    gross_expense_total: string;
    fixed_ratio_percent: string | null;
  };
  subscriptions: {
    items: {
      id: string | number;
      name: string;
      amount: string;
      frequency: string;
      monthly_amount: string;
      is_annualized: boolean;
    }[];
    monthly_total: string;
    skipped_unsupported_count: number;
  };
}

export interface RecurringItem {
  id: number;
  type: string;
  amount: string;
  category: { id: number; name: string; parent_name: string | null };
  payment_method: { id: number; name: string } | null;
  account_id: number | null;
  to_account_id: number | null;
  account_name: string | null;
  to_account_name: string | null;
  card: { id: number; name: string; card_type: string; is_group_card?: boolean; institution: string | null; last_four: string | null } | null;
  merchant: string | null;
  memo: string | null;
  frequency: string;
  day_of_month: number;
  is_active: boolean;
}

export interface Budget {
  id: number;
  category_id: number;
  category_name: string;
  year: number;
  month: number;
  budget: string;
  spent: string;
  usage_rate_percent: string | null;
  overrun: string;
  is_overrun: boolean;
}

export interface BudgetListResponse {
  year: number;
  month: number;
  basis?: ExpenseBasis;
  unallocated_reimbursement_offset?: string;
  items: Budget[];
}

export interface TargetAllocation {
  id: number;
  account_id: number;
  account_name: string;
  target_weight_percent: string;
  tolerance_band_percent: string;
}

export interface TargetAllocationSummaryResponse {
  items: TargetAllocation[];
  total_weight_percent: string;
  is_balanced: boolean;
  unbalanced_by: string;
}

export interface LedgerNarration {
  year: number;
  month: number;
  text: string;
  source: "gemini" | "llm" | "template";
  model?: string;
}

export type SavingsGoalPurpose = "housing" | "retirement" | "emergency" | "family" | "general";

export type SavingsGoalSettings = {
  target_amount: string;
  target_month: string;
  account_ids: number[];
  purpose?: SavingsGoalPurpose | null;
};

export type SavingsCoachAction = { category: string; spent: string; budget: string; overrun: string };
export type SavingsCoachResponse = {
  proposal: { action_month: string; baseline_month: string; baseline_amount: string | null; actions: SavingsCoachAction[] } | null;
  current_proposal: { action_month: string; baseline_month: string; baseline_amount: string | null; actions: SavingsCoachAction[] } | null;
  comparison: { month: string; baseline_month?: string; actions: SavingsCoachAction[]; baseline: string | null; actual: string | null; difference: string | null; status: 'compared' | 'insufficient_data' | 'accounts_changed' } | null;
};

export type SavingsCoachPaceStatus =
  | "ahead"
  | "on_track"
  | "behind"
  | "reached"
  | "insufficient_data";

export interface SavingsCoachAdviceActionItem {
  priority: number;
  title: string;
  detail: string;
  expected_monthly_effect?: string;
}

export interface SavingsCoachAdvice {
  headline: string;
  pace_status: SavingsCoachPaceStatus;
  summary: string;
  action_items: SavingsCoachAdviceActionItem[];
  watchouts: string[];
  disclaimer: string;
}

export interface SavingsCoachAdviceResponse {
  cached: boolean;
  period_key: string;
  source: AiBriefingSource | null;
  model: string | null;
  attempted_models: string[];
  input_hash: string | null;
  created_at: string | null;
  advice: SavingsCoachAdvice | null;
}

export type SavingsGoalForecast =
  | "estimated" | "reached" | "insufficient_history" | "non_positive_pace" | "out_of_range";

export type SavingsGoalResponse = {
  as_of_date: string;
  goal: SavingsGoalSettings | null;
  accounts: Array<{ id: number; name: string; type_name: string }>;
  unavailable_account_ids: number[];
  progress: {
    current_amount: string;
    remaining_amount: string;
    progress_percent: number;
    required_monthly_amount: string | null;
    monthly_pace: string | null;
    estimated_month: string | null;
    forecast: SavingsGoalForecast;
  } | null;
};

export type AiBriefingReportType = "monthly" | "weekly" | "portfolio" | "tax";
export type AiBriefingSource = "gemini" | "ollama" | "template";

export interface AiBriefingHealthSignal {
  domain: "cashflow" | "portfolio" | "tax" | "debt";
  status: "good" | "watch" | "action";
  summary: string;
}

export interface AiBriefingActionItem {
  priority: number;
  category: "cashflow" | "portfolio" | "tax" | "card" | "debt";
  title: string;
  rationale: string;
}

export interface AiBriefingReport {
  headline: string;
  health_signals: AiBriefingHealthSignal[];
  cross_insights: string[];
  cashflow_review: string;
  portfolio_review: string;
  tax_strategy: string;
  action_items: AiBriefingActionItem[];
  disclaimer: string;
}

export interface AiBriefingResponse {
  cached: boolean;
  report_type: AiBriefingReportType;
  period_key: string;
  source: AiBriefingSource | null;
  model: string | null;
  attempted_models: string[];
  input_hash: string | null;
  created_at: string | null;
  monthly_comparison?: import('@/lib/ai/monthly-comparison').MonthlyComparison | null;
  report: AiBriefingReport | null;
}

export interface LiabilityInstallment {
  id: number;
  liability_id: number;
  name: string;
  total_amount: string;
  remaining_amount: string;
  total_months: number;
  remaining_months: number;
  memo: string | null;
  is_active: boolean;
}

export interface Liability {
  id: number;
  type: string;
  name: string;
  institution: string | null;
  original_amount: string;
  current_balance: string;
  interest_rate: string | null;
  due_day: number | null;
  notes: string | null;
  is_active: boolean;
  installments?: LiabilityInstallment[];
}

export interface DashboardOverview {
  as_of: string;
  net_worth: {
    total_assets: string;
    total_liabilities: string;
    net_worth: string;
  };
  net_worth_delta: {
    previous_date: string;
    change_amount: string;
    change_rate: string;
  } | null;
  asset_breakdown: {
    investment: string;
    cash: string;
    investment_ratio: string;
    cash_ratio: string;
  };
  cashflow: {
    year: number;
    month: number;
    total_income: string;
    total_expense: string;
    net: string;
  };
  cashflow_comparison: {
    prev_month_income: string;
    prev_month_expense: string;
    income_change_rate?: string;
    expense_change_rate: string;
  } | null;
  accounts_summary: {
    account_id: number;
    name: string;
    type: string;
    category: string;
    total_value: string;
    ratio: string;
  }[];
  limit_alerts: { account_name: string; usage_rate: string; remaining: string }[];
  insights: {
    savings_rate: string | null;
    emergency_months: string | null;
    debt_ratio: string | null;
  };
}

export interface TrendPoint {
  date: string;
  total_assets: string;
  total_liabilities: string;
  net_worth: string;
}

export interface CashflowTrendPoint {
  year: number;
  month: number;
  income: string;
  expense: string;
  net: string;
}

export interface AccountPerformance {
  account_id: number;
  name: string;
  cost_basis: string;
  market_value: string;
  profit_loss: string;
  profit_loss_rate: string;
}

export interface AccountSnapshotPoint {
  snapshot_date: string;
  balance_value: string;
}

export interface TaxProfile {
  year: number;
  total_salary: number | null;
  child_count: number;
}

export type TaxCardPhase =
  | 'salary_required'
  | 'before_threshold'
  | 'after_threshold'
  | 'limit_reached';

export interface TaxCardScenario {
  phase: TaxCardPhase;
  recommended_payment: 'credit' | 'debit_cash' | 'any' | null;
  remaining_to_threshold: string;
  remaining_deduction_limit: string;
  credit_rate_percent: number;
  debit_cash_rate_percent: number;
  summary: string;
}

export interface TaxCardTracker {
  year: number;
  total_salary: number | null;
  child_count: number;
  threshold: string;
  eligible_total: string;
  excluded_stats_eligible_total?: string;
  excluded_stats_eligible_count?: number;
  unmapped_total: string;
  unmapped_count: number;
  over_threshold: string;
  progress_rate: string;
  base_limit: number | null;
  base_limit_label: string | null;
  status: string;
  raw_deduction: string;
  expected_deduction: string;
  scenario: TaxCardScenario;
  by_code: {
    code: string;
    label: string;
    rate: number;
    amount: string;
    deduction: string;
  }[];
  monthly: {
    month: number;
    eligible: string;
  }[];
}

export type ProductiveIsaIneligibleReason =
  | 'NOT_YOUTH'
  | 'NO_SALARY'
  | 'OVER_SALARY_75M'
  | 'NO_CONTRIBUTION';

export interface TaxSavingSimulation {
  year: number;
  total_salary: number | null;
  is_youth: boolean;
  pension_contributed_so_far: string;
  pension_savings_contributed_so_far: string;
  irp_contributed_so_far: string;
  productive_isa_contributed_so_far: string;
  isa_conversion_applied: string;
  card: {
    expected_deduction: string;
    marginal_rate: number | null;
    marginal_rate_label: string | null;
    saving: string | null;
  };
  pension: {
    contribution: string;
    credit_rate: number;
    credit_rate_label: string;
    eligible: string;
    base_limit: string;
    isa_bonus_limit: string;
    total_limit: string;
    credit: string;
    savings: {
      contribution: string;
      limit: string;
      eligible: string;
      credit_rate: number;
      credit: string;
    };
    irp: {
      contribution: string;
      eligible: string;
      credit_rate: number;
      credit_rate_label: string;
      credit: string;
    };
  };
  productive_isa: {
    contribution: string;
    eligible: boolean;
    deduction_limit: string;
    deduction: string;
    marginal_rate: number | null;
    saving: string | null;
    ineligible_reason: ProductiveIsaIneligibleReason | null;
  };
  total_saving: string | null;
  warnings: string[];
  assumptions: string[];
}

export type TaxReconcileStatus = 'matched' | 'within_tolerance' | 'mismatch';

export interface TaxReconcileRow {
  code: 'CREDIT' | 'DEBIT_CASH' | 'BOOK_PERF' | 'MARKET';
  label: string;
  app_amount: string;
  hometax_amount: string;
  diff_amount: string;
  diff_rate: string | null;
  within_tolerance: boolean;
  status: TaxReconcileStatus;
}

export interface TaxReconcileTotal {
  app_total: string;
  hometax_total: string;
  diff_amount: string;
  diff_rate: string | null;
  within_tolerance: boolean;
  status: TaxReconcileStatus;
}

export interface TaxReconcileCause {
  code: 'CREDIT' | 'DEBIT_CASH' | 'BOOK_PERF' | 'MARKET' | 'TOTAL' | 'UNMAPPED';
  severity: 'info' | 'warning';
  title: string;
  detail: string;
}

export interface TaxReconcileResult {
  year: number;
  file_name: string;
  file_format: 'xlsx' | 'csv' | 'html-xls';
  parsed_row_count: number;
  skipped_row_count: number;
  tolerance_percent: number;
  overall_within_tolerance: boolean;
  total: TaxReconcileTotal;
  by_code: TaxReconcileRow[];
  app_unmapped_count: number;
  app_unmapped_total: string;
  discrepancy_causes: TaxReconcileCause[];
  warnings: string[];
}

export type YearEndChecklistItemCode =
  | 'PENSION_REMAINING'
  | 'PENSION_DONE'
  | 'NO_PENSION_DATA'
  | 'ISA_REMAINING'
  | 'ISA_DONE'
  | 'NO_ISA_DATA'
  | 'CARD_THRESHOLD'
  | 'CARD_OK'
  | 'NO_SALARY';

export interface YearEndChecklistItem {
  code: YearEndChecklistItemCode;
  severity: 'info' | 'warning';
  title: string;
  detail: string;
  remaining: string | null;
  action_href: string;
}

export interface YearEndChecklist {
  year: number;
  month: number;
  visible: boolean;
  pension_limit: string;
  pension_contributed: string;
  isa_limit: string;
  isa_contributed: string;
  items: YearEndChecklistItem[];
}
