import { z } from "zod";

import { dateSchema, decimalSchema } from "@/lib/validations/account";
import { cardBriefSchema } from "@/lib/validations/card";

export const categoryChildSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  parent_id: z.number().int().nullable(),
  type: z.string(),
  sort_order: z.number().int(),
  is_system: z.boolean(),
  is_active: z.boolean(),
});

export const categoryTreeSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  type: z.string(),
  parent_id: z.number().int().nullable(),
  sort_order: z.number().int(),
  is_system: z.boolean(),
  is_active: z.boolean(),
  children: z.array(categoryChildSchema).default([]),
});

export const categoryResponseSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  type: z.string(),
  parent_id: z.number().int().nullable(),
  sort_order: z.number().int(),
  is_system: z.boolean(),
  is_active: z.boolean(),
});

export const categoryCreateSchema = z.object({
  name: z.string(),
  type: z.string(),
  parent_id: z.number().int().nullable().optional(),
  sort_order: z.number().int().default(0),
});

export const categoryUpdateSchema = z.object({
  name: z.string().optional(),
  sort_order: z.number().int().optional(),
  is_active: z.boolean().optional(),
});

export const paymentMethodResponseSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  is_system: z.boolean(),
});

export const paymentMethodCreateSchema = z.object({
  name: z.string(),
});

export const categoryBriefSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  parent_name: z.string().nullable().optional(),
});

export const paymentMethodBriefSchema = z.object({
  id: z.number().int(),
  name: z.string(),
});

export const linkedTransactionSummarySchema = z.object({
  id: z.number().int(),
  transaction_date: z.string(),
  type: z.string(),
  amount: decimalSchema,
  category: categoryBriefSchema,
  merchant: z.string().nullable(),
  memo: z.string().nullable(),
});

export const ledgerTransactionResponseSchema = z.object({
  id: z.number().int(),
  transaction_date: z.string(),
  type: z.string(),
  amount: decimalSchema,
  category: categoryBriefSchema,
  payment_method: paymentMethodBriefSchema.nullable().optional(),
  account_id: z.number().int().nullable(),
  to_account_id: z.number().int().nullable(),
  account_name: z.string().nullable().optional(),
  to_account_name: z.string().nullable().optional(),
  card: cardBriefSchema.nullable().optional(),
  linked_transaction_id: z.number().int().nullable().optional(),
  linked_transaction_summary: linkedTransactionSummarySchema.nullable().optional(),
  settled_amount: decimalSchema.optional(),
  settlement_count: z.number().int().optional(),
  net_amount: decimalSchema.optional(),
  merchant: z.string().nullable(),
  memo: z.string().nullable(),
  is_fixed: z.boolean(),
  exclude_from_stats: z.boolean().default(false),
  tags: z.array(z.string()).default([]),
});

export const ledgerTransactionCreateSchema = z.object({
  transaction_date: dateSchema,
  type: z.string(),
  amount: decimalSchema,
  category_id: z.number().int().nullable().optional(),
  payment_method_id: z.number().int().nullable().optional(),
  account_id: z.number().int().nullable().optional(),
  to_account_id: z.number().int().nullable().optional(),
  card_id: z.number().int().nullable().optional(),
  linked_transaction_id: z.number().int().nullable().optional(),
  merchant: z.string().nullable().optional(),
  memo: z.string().nullable().optional(),
  is_fixed: z.boolean().default(false),
  exclude_from_stats: z.boolean().optional(),
  tag_names: z.array(z.string()).default([]),
});

export const ledgerTransactionUpdateSchema = z.object({
  transaction_date: dateSchema.optional(),
  type: z.string().optional(),
  amount: decimalSchema.optional(),
  category_id: z.number().int().nullable().optional(),
  payment_method_id: z.number().int().nullable().optional(),
  account_id: z.number().int().nullable().optional(),
  to_account_id: z.number().int().nullable().optional(),
  card_id: z.number().int().nullable().optional(),
  linked_transaction_id: z.number().int().nullable().optional(),
  merchant: z.string().nullable().optional(),
  memo: z.string().nullable().optional(),
  is_fixed: z.boolean().optional(),
  exclude_from_stats: z.boolean().optional(),
  tag_names: z.array(z.string()).nullable().optional(),
});

export const ledgerSummaryCategorySchema = z.object({
  category_id: z.number().int(),
  category_name: z.string(),
  parent_name: z.string().nullable(),
  amount: decimalSchema,
  ratio: decimalSchema,
});

export const ledgerSummaryComparisonSchema = z.object({
  prev_month_expense: decimalSchema,
  expense_change_rate: decimalSchema,
});

export const ledgerSummaryCardSchema = z.object({
  card_id: z.number().int(),
  card_name: z.string(),
  card_type: z.string(),
  institution: z.string().nullable().optional(),
  last_four: z.string().nullable().optional(),
  amount: decimalSchema,
  ratio: decimalSchema,
});

export const ledgerSummarySurplusDebtItemSchema = z.object({
  key: z.string(),
  balance: decimalSchema,
  annual_rate_percent: decimalSchema.nullable(),
  allocated: decimalSchema,
  skipped_reason: z.string().nullable(),
  is_card_balance: z.boolean().optional().default(false),
});

export const ledgerSummarySurplusAllocationSchema = z.object({
  surplus: decimalSchema,
  emergency_target_months: z.number().int(),
  high_interest_rate_threshold: decimalSchema,
  emergency_fund: decimalSchema,
  avg_monthly_expense: decimalSchema,
  emergency: z.object({
    target: decimalSchema,
    shortfall: decimalSchema,
    allocated: decimalSchema,
    skipped_reason: z.string().nullable(),
  }),
  debts: z.object({
    allocated: decimalSchema,
    items: z.array(ledgerSummarySurplusDebtItemSchema),
  }),
  pension: z.object({
    remaining: decimalSchema.nullable(),
    allocated: decimalSchema,
    skipped_reason: z.string().nullable(),
  }),
  isa: z.object({
    remaining: decimalSchema.nullable(),
    allocated: decimalSchema,
    skipped_reason: z.string().nullable(),
  }),
  general: z.object({
    allocated: decimalSchema,
  }),
});

export const ledgerSummaryDeficitBudgetOverrunSchema = z.object({
  category_key: z.string(),
  budget: decimalSchema,
  spent: decimalSchema,
  overrun: decimalSchema,
  usage_rate_percent: decimalSchema,
});

export const ledgerSummaryDeficitIncreaseSchema = z.object({
  category_key: z.string(),
  current: decimalSchema,
  avg_3m: decimalSchema,
  delta: decimalSchema,
  change_rate_percent: decimalSchema.nullable(),
  is_new: z.boolean(),
});

export const ledgerSummaryDeficitSubscriptionSchema = z.object({
  id: z.union([z.string(), z.number().int()]),
  name: z.string(),
  amount: decimalSchema,
  frequency: z.string(),
  monthly_amount: decimalSchema,
  is_annualized: z.boolean(),
});

export const ledgerSummaryDeficitResponseSchema = z.object({
  is_deficit: z.boolean(),
  deficit: decimalSchema,
  skipped_reason: z.string().nullable(),
  budget_overruns: z.object({
    items: z.array(ledgerSummaryDeficitBudgetOverrunSchema),
    skipped_invalid_count: z.number().int(),
    skipped_reason: z.string().nullable(),
  }),
  top_increases: z.object({
    top_n: z.number().int(),
    items: z.array(ledgerSummaryDeficitIncreaseSchema),
  }),
  fixed_expense: z.object({
    fixed_total: decimalSchema,
    variable_total: decimalSchema,
    gross_expense_total: decimalSchema,
    fixed_ratio_percent: decimalSchema.nullable(),
  }),
  subscriptions: z.object({
    items: z.array(ledgerSummaryDeficitSubscriptionSchema),
    monthly_total: decimalSchema,
    skipped_unsupported_count: z.number().int(),
  }),
});

export const ledgerSummaryResponseSchema = z.object({
  period: z.object({ year: z.number().int(), month: z.number().int() }),
  basis: z.enum(["gross", "net"]).optional(),
  total_income: decimalSchema,
  total_expense: decimalSchema,
  reimbursement_out_total: decimalSchema,
  reimbursement_in_total: decimalSchema,
  linked_reimbursement_in_total: decimalSchema.optional(),
  linked_out_repaid_total: decimalSchema.optional(),
  unlinked_reimbursement_offset: decimalSchema.optional(),
  unallocated_reimbursement_offset: decimalSchema.optional(),
  net_expense: decimalSchema,
  net_cashflow: decimalSchema,
  net_expense_cashflow: decimalSchema.optional(),
  by_category: z.array(ledgerSummaryCategorySchema),
  by_category_net: z.array(ledgerSummaryCategorySchema).optional(),
  by_card: z.array(ledgerSummaryCardSchema).default([]),
  comparison: ledgerSummaryComparisonSchema.nullable().optional(),
  surplus_allocation: ledgerSummarySurplusAllocationSchema.optional(),
  deficit_response: ledgerSummaryDeficitResponseSchema.optional(),
});

export const narrationRequestSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  provider: z.enum(["ollama", "gemini", "auto"]).optional(),
});

export const narrationResponseSchema = z.object({
  year: z.number().int(),
  month: z.number().int(),
  text: z.string(),
  source: z.enum(["gemini", "llm", "template"]),
  model: z.string().optional(),
});

export const tagResponseSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  usage_count: z.number().int(),
});

export const tagCreateSchema = z.object({
  name: z.string(),
});

export const recurringItemResponseSchema = z.object({
  id: z.number().int(),
  type: z.string(),
  amount: decimalSchema,
  category: categoryBriefSchema,
  payment_method: paymentMethodBriefSchema.nullable().optional(),
  account_id: z.number().int().nullable().optional(),
  to_account_id: z.number().int().nullable().optional(),
  account_name: z.string().nullable().optional(),
  to_account_name: z.string().nullable().optional(),
  card: cardBriefSchema.nullable().optional(),
  merchant: z.string().nullable(),
  memo: z.string().nullable(),
  frequency: z.string(),
  day_of_month: z.number().int(),
  is_active: z.boolean(),
});

export const recurringItemCreateSchema = z.object({
  type: z.string(),
  amount: decimalSchema,
  category_id: z.number().int().nullable().optional(),
  payment_method_id: z.number().int().nullable().optional(),
  account_id: z.number().int().nullable().optional(),
  to_account_id: z.number().int().nullable().optional(),
  card_id: z.number().int().nullable().optional(),
  merchant: z.string().nullable().optional(),
  memo: z.string().nullable().optional(),
  frequency: z.string().default("monthly"),
  day_of_month: z.number().int().min(1).max(31).default(1),
});

export const recurringItemUpdateSchema = z.object({
  type: z.string().optional(),
  amount: decimalSchema.optional(),
  category_id: z.number().int().nullable().optional(),
  payment_method_id: z.number().int().nullable().optional(),
  account_id: z.number().int().nullable().optional(),
  to_account_id: z.number().int().nullable().optional(),
  card_id: z.number().int().nullable().optional(),
  merchant: z.string().nullable().optional(),
  memo: z.string().nullable().optional(),
  frequency: z.string().optional(),
  day_of_month: z.number().int().min(1).max(31).optional(),
  is_active: z.boolean().optional(),
});

export type CategoryBrief = z.infer<typeof categoryBriefSchema>;
export type LedgerTransactionResponse = z.infer<typeof ledgerTransactionResponseSchema>;
export type RecurringItemResponse = z.infer<typeof recurringItemResponseSchema>;
