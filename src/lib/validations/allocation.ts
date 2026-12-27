import { z } from "zod";

import { decimalSchema } from "@/lib/validations/account";

const weightSchema = decimalSchema.refine(
  (value) => value.gte(0) && value.lte(100),
  {
    message: "목표 비중은 0 이상 100 이하여야 합니다.",
  },
);

const bandSchema = decimalSchema.refine(
  (value) => value.gte(0) && value.lte(100),
  {
    message: "허용 밴드는 0 이상 100 이하여야 합니다.",
  },
);

export const targetAllocationUpsertSchema = z.object({
  account_id: z.number().int(),
  target_weight_percent: weightSchema,
  tolerance_band_percent: bandSchema,
});

export const targetAllocationUpdateSchema = z.object({
  target_weight_percent: weightSchema,
  tolerance_band_percent: bandSchema,
});

export type TargetAllocationUpsert = z.infer<typeof targetAllocationUpsertSchema>;
export type TargetAllocationUpdate = z.infer<typeof targetAllocationUpdateSchema>;
