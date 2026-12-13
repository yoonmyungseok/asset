import { z } from "zod";

import { dateSchema, decimalSchema } from "@/lib/validations/account";

export const cardBriefSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  card_type: z.string(),
  institution: z.string().nullable().optional(),
  last_four: z.string().nullable().optional(),
});

export const cardBenefitTypeSchema = z.enum(["discount", "cashback", "point", "other"]);

export const cardBenefitResponseSchema = z.object({
  id: z.number().int(),
  card_id: z.number().int(),
  category: z.string(),
  title: z.string(),
  benefit_type: cardBenefitTypeSchema,
  rate_or_amount: z.string(),
  monthly_limit: z.string().nullable(),
  min_spending: z.number().int().nullable(),
  condition_text: z.string().nullable(),
  is_active: z.boolean(),
  sort_order: z.number().int(),
});

export const cardBenefitCreateSchema = z.object({
  category: z.string().trim().min(1, "카테고리를 입력해 주세요.").max(40),
  title: z.string().trim().min(1, "혜택명을 입력해 주세요.").max(100),
  benefit_type: cardBenefitTypeSchema.default("discount"),
  rate_or_amount: z.string().trim().min(1, "할인/적립률 또는 금액을 입력해 주세요.").max(60),
  monthly_limit: z.string().trim().max(60).nullable().optional(),
  min_spending: z.number().int().min(0).nullable().optional(),
  condition_text: z.string().trim().max(200).nullable().optional(),
  is_active: z.boolean().optional(),
  sort_order: z.number().int().min(0).optional(),
});

export const cardBenefitUpdateSchema = z.object({
  category: z.string().trim().min(1).max(40).optional(),
  title: z.string().trim().min(1).max(100).optional(),
  benefit_type: cardBenefitTypeSchema.optional(),
  rate_or_amount: z.string().trim().min(1).max(60).optional(),
  monthly_limit: z.string().trim().max(60).nullable().optional(),
  min_spending: z.number().int().min(0).nullable().optional(),
  condition_text: z.string().trim().max(200).nullable().optional(),
  is_active: z.boolean().optional(),
  sort_order: z.number().int().min(0).optional(),
});

export const cardResponseSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  card_type: z.string(),
  institution: z.string().nullable(),
  last_four: z.string().nullable(),
  linked_account_id: z.number().int().nullable(),
  linked_account_name: z.string().nullable().optional(),
  linked_liability_id: z.number().int().nullable(),
  linked_liability_name: z.string().nullable().optional(),
  settlement_account_id: z.number().int().nullable(),
  settlement_account_name: z.string().nullable().optional(),
  due_day: z.number().int().nullable(),
  is_active: z.boolean(),
  benefits: z.array(cardBenefitResponseSchema).optional(),
});

export const cardCreateSchema = z.object({
  name: z.string(),
  card_type: z.enum(["debit", "credit"]),
  institution: z.string().nullable().optional(),
  last_four: z.string().max(4).nullable().optional(),
  linked_account_id: z.number().int().nullable().optional(),
  settlement_account_id: z.number().int().nullable().optional(),
  due_day: z.number().int().min(1).max(31).nullable().optional(),
});

export const cardUpdateSchema = z.object({
  name: z.string().optional(),
  institution: z.string().nullable().optional(),
  last_four: z.string().max(4).nullable().optional(),
  linked_account_id: z.number().int().nullable().optional(),
  settlement_account_id: z.number().int().nullable().optional(),
  due_day: z.number().int().min(1).max(31).nullable().optional(),
  is_active: z.boolean().optional(),
});

export const cardSettlementResponseSchema = z.object({
  id: z.number().int(),
  card_id: z.number().int(),
  card_name: z.string(),
  year: z.number().int(),
  month: z.number().int(),
  amount: decimalSchema,
  settlement_date: dateSchema,
});

export type CardBrief = z.infer<typeof cardBriefSchema>;
export type CardResponse = z.infer<typeof cardResponseSchema>;
export type CardBenefitResponse = z.infer<typeof cardBenefitResponseSchema>;
export type CardSettlementResponse = z.infer<typeof cardSettlementResponseSchema>;
