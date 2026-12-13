-- CreateTable
CREATE TABLE "liability_installments" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "liability_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "total_amount" DECIMAL NOT NULL DEFAULT 0,
    "remaining_amount" DECIMAL NOT NULL DEFAULT 0,
    "total_months" INTEGER NOT NULL,
    "remaining_months" INTEGER NOT NULL,
    "memo" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "liability_installments_liability_id_fkey" FOREIGN KEY ("liability_id") REFERENCES "liabilities" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "liability_installments_liability_id_idx" ON "liability_installments"("liability_id");
