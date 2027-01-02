CREATE TABLE "savings_goals" (
    "id" INTEGER NOT NULL PRIMARY KEY CHECK ("id" = 1),
    "target_amount" DECIMAL NOT NULL,
    "target_month" TEXT NOT NULL,
    "account_ids" JSONB NOT NULL
);
