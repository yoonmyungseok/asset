-- AlterTable
ALTER TABLE "tax_card_rule_years" ADD COLUMN "child_count" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "tax_card_base_limits" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "rule_year_id" INTEGER NOT NULL,
    "max_total_salary" INTEGER,
    "min_child_count" INTEGER NOT NULL DEFAULT 0,
    "base_limit" INTEGER NOT NULL,
    "label" TEXT,
    CONSTRAINT "tax_card_base_limits_rule_year_id_fkey" FOREIGN KEY ("rule_year_id") REFERENCES "tax_card_rule_years" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_tax_base_limit" ON "tax_card_base_limits"("rule_year_id", "max_total_salary", "min_child_count");
