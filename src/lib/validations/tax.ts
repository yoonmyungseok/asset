import { z } from "zod";

import { decimalSchema } from "@/lib/validations/account";

export const taxProfileUpdateSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  total_salary: z.number().int().min(0).max(10_000_000_000),
});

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

export const taxTrackerResponseSchema = z.object({
  year: z.number().int(),
  total_salary: z.number().int().nullable(),
  threshold: decimalSchema,
  eligible_total: decimalSchema,
  unmapped_total: decimalSchema,
  unmapped_count: z.number().int().min(0),
  over_threshold: decimalSchema,
  progress_rate: decimalSchema,
  base_limit: z.number().int().nullable(),
  raw_deduction: decimalSchema,
  expected_deduction: decimalSchema,
  by_code: z.array(taxCodeBreakdownSchema),
  monthly: z.array(taxMonthlySchema),
});

export type TaxProfileUpdate = z.infer<typeof taxProfileUpdateSchema>;
