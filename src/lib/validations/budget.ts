import { z } from "zod";

import { decimalSchema } from "@/lib/validations/account";

const budgetAmountSchema = decimalSchema.refine((value) => value.gte(0), {
  message: "예산 금액은 0 이상이어야 합니다.",
});

const budgetPeriodSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
});

export const budgetUpsertSchema = budgetPeriodSchema.extend({
  category_id: z.number().int(),
  amount: budgetAmountSchema,
});

export const budgetUpdateSchema = z.object({
  amount: budgetAmountSchema,
});

export const budgetResponseSchema = budgetPeriodSchema.extend({
  id: z.number().int(),
  category_id: z.number().int(),
  category_name: z.string(),
  budget: decimalSchema,
  spent: decimalSchema,
  usage_rate_percent: decimalSchema.nullable(),
  overrun: decimalSchema,
  is_overrun: z.boolean(),
});

export type BudgetUpsert = z.infer<typeof budgetUpsertSchema>;
export type BudgetUpdate = z.infer<typeof budgetUpdateSchema>;
