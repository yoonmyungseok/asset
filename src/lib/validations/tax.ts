import { z } from "zod";

import { decimalSchema } from "@/lib/validations/account";

export const taxProfileUpdateSchema = z
  .object({
    year: z.number().int().min(2000).max(2100),
    total_salary: z.number().int().min(0).max(10_000_000_000).optional(),
    child_count: z.number().int().min(0).max(10).optional(),
  })
  .refine(
    (value) => value.total_salary !== undefined || value.child_count !== undefined,
    { message: "총급여 또는 자녀 수 중 하나 이상을 입력해 주세요." },
  );

export const taxCodeBreakdownSchema = z.object({
  code: z.string(),
  label: z.string(),
  rate: z.number(),
  amount: decimalSchema,
  deduction: decimalSchema,
});

export const taxMonthlySchema = z.object({
  month: z.number().int().min(1).max(12),
  eligible: decimalSchema,
});

export const taxCardScenarioSchema = z.object({
  phase: z.enum([
    "salary_required",
    "before_threshold",
    "after_threshold",
    "limit_reached",
  ]),
  recommended_payment: z.enum(["credit", "debit_cash", "any"]).nullable(),
  remaining_to_threshold: decimalSchema,
  remaining_deduction_limit: decimalSchema,
  credit_rate_percent: z.number(),
  debit_cash_rate_percent: z.number(),
  summary: z.string(),
});

export const taxTrackerResponseSchema = z.object({
  year: z.number().int(),
  total_salary: z.number().int().nullable(),
  child_count: z.number().int().min(0),
  threshold: decimalSchema,
  eligible_total: decimalSchema,
  excluded_stats_eligible_total: decimalSchema,
  excluded_stats_eligible_count: z.number().int().min(0),
  unmapped_total: decimalSchema,
  unmapped_count: z.number().int().min(0),
  over_threshold: decimalSchema,
  progress_rate: decimalSchema,
  base_limit: z.number().int().nullable(),
  base_limit_label: z.string().nullable(),
  status: z.string(),
  raw_deduction: decimalSchema,
  expected_deduction: decimalSchema,
  scenario: taxCardScenarioSchema,
  by_code: z.array(taxCodeBreakdownSchema),
  monthly: z.array(taxMonthlySchema),
});

export type TaxProfileUpdate = z.infer<typeof taxProfileUpdateSchema>;

export const reconcileStatusSchema = z.enum([
  "matched",
  "within_tolerance",
  "mismatch",
]);

export const taxReconcileRowSchema = z.object({
  code: z.enum(["CREDIT", "DEBIT_CASH", "BOOK_PERF", "MARKET"]),
  label: z.string(),
  app_amount: decimalSchema,
  hometax_amount: decimalSchema,
  diff_amount: decimalSchema,
  diff_rate: decimalSchema.nullable(),
  within_tolerance: z.boolean(),
  status: reconcileStatusSchema,
});

export const taxReconcileTotalSchema = z.object({
  app_total: decimalSchema,
  hometax_total: decimalSchema,
  diff_amount: decimalSchema,
  diff_rate: decimalSchema.nullable(),
  within_tolerance: z.boolean(),
  status: reconcileStatusSchema,
});

export const taxReconcileCauseSchema = z.object({
  code: z.enum(["CREDIT", "DEBIT_CASH", "BOOK_PERF", "MARKET", "TOTAL", "UNMAPPED"]),
  severity: z.enum(["info", "warning"]),
  title: z.string(),
  detail: z.string(),
});

export const taxSavingSimulationQuerySchema = z.object({
  year: z.number().int().min(2000).max(2100),
  pension_contribution: z.number().int().min(0).max(100_000_000).optional(),
  pension_savings_contribution: z.number().int().min(0).max(100_000_000).optional(),
  irp_contribution: z.number().int().min(0).max(100_000_000).optional(),
  isa_conversion_amount: z.number().int().min(0).max(100_000_000).optional(),
  productive_isa_contribution: z.number().int().min(0).max(200_000_000).optional(),
  is_youth: z.boolean().optional(),
});

export const yearEndChecklistQuerySchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12).optional(),
});

export const yearEndChecklistItemSchema = z.object({
  code: z.enum([
    "PENSION_REMAINING",
    "PENSION_DONE",
    "NO_PENSION_DATA",
    "ISA_REMAINING",
    "ISA_DONE",
    "NO_ISA_DATA",
    "CARD_THRESHOLD",
    "CARD_OK",
    "NO_SALARY",
  ]),
  severity: z.enum(["info", "warning"]),
  title: z.string(),
  detail: z.string(),
  remaining: decimalSchema.nullable(),
  action_href: z.string(),
});

export const yearEndChecklistResponseSchema = z.object({
  year: z.number().int(),
  month: z.number().int().min(1).max(12),
  visible: z.boolean(),
  pension_limit: decimalSchema,
  pension_contributed: decimalSchema,
  isa_limit: decimalSchema,
  isa_contributed: decimalSchema,
  items: z.array(yearEndChecklistItemSchema),
});

export type YearEndChecklistQuery = z.infer<typeof yearEndChecklistQuerySchema>;

export const taxSavingSimulationResponseSchema = z.object({
  year: z.number().int(),
  total_salary: z.number().int().nullable(),
  is_youth: z.boolean(),
  pension_contributed_so_far: decimalSchema,
  pension_savings_contributed_so_far: decimalSchema,
  irp_contributed_so_far: decimalSchema,
  productive_isa_contributed_so_far: decimalSchema,
  isa_conversion_applied: decimalSchema,
  card: z.object({
    expected_deduction: decimalSchema,
    marginal_rate: z.number().nullable(),
    marginal_rate_label: z.string().nullable(),
    saving: decimalSchema.nullable(),
  }),
  pension: z.object({
    contribution: decimalSchema,
    credit_rate: z.number(),
    credit_rate_label: z.string(),
    eligible: decimalSchema,
    base_limit: decimalSchema,
    isa_bonus_limit: decimalSchema,
    total_limit: decimalSchema,
    credit: decimalSchema,
    savings: z.object({
      contribution: decimalSchema,
      limit: decimalSchema,
      eligible: decimalSchema,
      credit_rate: z.number(),
      credit: decimalSchema,
    }),
    irp: z.object({
      contribution: decimalSchema,
      eligible: decimalSchema,
      credit_rate: z.number(),
      credit_rate_label: z.string(),
      credit: decimalSchema,
    }),
  }),
  productive_isa: z.object({
    contribution: decimalSchema,
    eligible: z.boolean(),
    deduction_limit: decimalSchema,
    deduction: decimalSchema,
    marginal_rate: z.number().nullable(),
    saving: decimalSchema.nullable(),
    ineligible_reason: z
      .enum(["NOT_YOUTH", "NO_SALARY", "OVER_SALARY_75M", "NO_CONTRIBUTION"])
      .nullable(),
  }),
  total_saving: decimalSchema.nullable(),
  warnings: z.array(z.string()),
  assumptions: z.array(z.string()),
});

export type TaxSavingSimulationQuery = z.infer<
  typeof taxSavingSimulationQuerySchema
>;

export const taxReconcileResponseSchema = z.object({
  year: z.number().int(),
  file_name: z.string(),
  file_format: z.enum(["xlsx", "csv", "html-xls"]),
  parsed_row_count: z.number().int().min(0),
  skipped_row_count: z.number().int().min(0),
  tolerance_percent: z.number(),
  overall_within_tolerance: z.boolean(),
  total: taxReconcileTotalSchema,
  by_code: z.array(taxReconcileRowSchema),
  app_unmapped_count: z.number().int().min(0),
  app_unmapped_total: decimalSchema,
  discrepancy_causes: z.array(taxReconcileCauseSchema),
  warnings: z.array(z.string()),
});
