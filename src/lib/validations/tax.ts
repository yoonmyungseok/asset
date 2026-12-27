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
