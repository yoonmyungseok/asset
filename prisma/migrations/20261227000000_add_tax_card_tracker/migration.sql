-- CreateTable
CREATE TABLE "tax_card_rule_years" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "year" INTEGER NOT NULL,
    "total_salary" INTEGER,
    "threshold_rate" REAL NOT NULL DEFAULT 0.25,
    "base_limit_under_70m" INTEGER NOT NULL DEFAULT 3000000,
    "base_limit_70m_to_120m" INTEGER NOT NULL DEFAULT 2500000,
    "base_limit_over_120m" INTEGER NOT NULL DEFAULT 2000000,
    "extra_limit" INTEGER NOT NULL DEFAULT 3000000,
    "status" TEXT NOT NULL DEFAULT 'draft-assumption',
    "source_note" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "tax_card_rates" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "rule_year_id" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "rate" REAL NOT NULL,
    "applies_to" TEXT,
    "note" TEXT,
    CONSTRAINT "tax_card_rates_rule_year_id_fkey" FOREIGN KEY ("rule_year_id") REFERENCES "tax_card_rule_years" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "tax_deduction_mappings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "rule_year_id" INTEGER NOT NULL,
    "source_kind" TEXT NOT NULL,
    "source_value" TEXT NOT NULL,
    "deduction_code" TEXT NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    CONSTRAINT "tax_deduction_mappings_rule_year_id_fkey" FOREIGN KEY ("rule_year_id") REFERENCES "tax_card_rule_years" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "tax_card_rule_years_year_key" ON "tax_card_rule_years"("year");

-- CreateIndex
CREATE UNIQUE INDEX "uq_tax_rate_year_code" ON "tax_card_rates"("rule_year_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "uq_tax_mapping_source" ON "tax_deduction_mappings"("rule_year_id", "source_kind", "source_value");
