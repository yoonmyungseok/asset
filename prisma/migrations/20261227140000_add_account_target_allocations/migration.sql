-- CreateTable
CREATE TABLE "account_target_allocations" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "account_id" INTEGER NOT NULL,
    "target_weight_percent" DECIMAL NOT NULL DEFAULT 0,
    "tolerance_band_percent" DECIMAL NOT NULL DEFAULT 0,
    CONSTRAINT "account_target_allocations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "account_target_allocations_account_id_key" ON "account_target_allocations"("account_id");
