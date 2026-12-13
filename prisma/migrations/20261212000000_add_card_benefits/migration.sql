-- CreateTable
CREATE TABLE "card_benefits" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "card_id" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "benefit_type" TEXT NOT NULL DEFAULT 'discount',
    "rate_or_amount" TEXT NOT NULL,
    "monthly_limit" TEXT,
    "min_spending" INTEGER,
    "condition_text" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "card_benefits_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "cards" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "card_benefits_card_id_idx" ON "card_benefits"("card_id");
