-- AlterTable
ALTER TABLE "tax_card_rule_years" ADD COLUMN "extra_limit_over_70m" INTEGER NOT NULL DEFAULT 1000000;
