import { z } from "zod";

export const SAVINGS_GOAL_PURPOSES = [
  "housing",
  "retirement",
  "emergency",
  "family",
  "general",
] as const;

export const savingsGoalPurposeSchema = z.enum(SAVINGS_GOAL_PURPOSES);

export const savingsGoalSchema = z.object({
  target_amount: z.string().regex(/^[1-9]\d{0,14}$/, "목표 금액을 1원 이상 15자리 이하의 정수로 입력해 주세요."),
  target_month: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/, "목표월을 선택해 주세요."),
  account_ids: z.array(z.int().min(1).max(2_147_483_647))
    .min(1, "포함할 계좌를 하나 이상 선택해 주세요.")
    .refine((ids) => new Set(ids).size === ids.length, "같은 계좌를 두 번 선택할 수 없습니다."),
  purpose: savingsGoalPurposeSchema.nullable().optional(),
});

export const savingsCoachAdvicePostSchema = z.object({
  provider: z.enum(["auto", "gemini", "ollama", "template"]).optional(),
  force: z.boolean().default(false),
});
