-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ledger_transactions" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "transaction_date" DATETIME NOT NULL,
    "type" TEXT NOT NULL,
    "amount" DECIMAL NOT NULL,
    "category_id" INTEGER NOT NULL,
    "payment_method_id" INTEGER,
    "account_id" INTEGER,
    "to_account_id" INTEGER,
    "card_id" INTEGER,
    "linked_transaction_id" INTEGER,
    "merchant" TEXT,
    "memo" TEXT,
    "is_fixed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ledger_transactions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ledger_transactions_payment_method_id_fkey" FOREIGN KEY ("payment_method_id") REFERENCES "payment_methods" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ledger_transactions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ledger_transactions_to_account_id_fkey" FOREIGN KEY ("to_account_id") REFERENCES "accounts" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ledger_transactions_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "cards" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ledger_transactions_linked_transaction_id_fkey" FOREIGN KEY ("linked_transaction_id") REFERENCES "ledger_transactions" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_ledger_transactions" ("account_id", "amount", "card_id", "category_id", "created_at", "id", "is_fixed", "memo", "merchant", "payment_method_id", "to_account_id", "transaction_date", "type") SELECT "account_id", "amount", "card_id", "category_id", "created_at", "id", "is_fixed", "memo", "merchant", "payment_method_id", "to_account_id", "transaction_date", "type" FROM "ledger_transactions";
DROP TABLE "ledger_transactions";
ALTER TABLE "new_ledger_transactions" RENAME TO "ledger_transactions";
CREATE INDEX "ledger_transactions_linked_transaction_id_idx" ON "ledger_transactions"("linked_transaction_id");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
