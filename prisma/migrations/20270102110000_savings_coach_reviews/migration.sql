ALTER TABLE "savings_goals" ADD COLUMN "account_revision" INTEGER NOT NULL DEFAULT 0;
CREATE TABLE "savings_coach_reviews" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "action_month" TEXT NOT NULL,
  "account_revision" INTEGER NOT NULL,
  "account_ids" JSONB NOT NULL,
  "baseline_month" TEXT NOT NULL,
  "baseline_amount" TEXT,
  "actions" JSONB NOT NULL
);
CREATE UNIQUE INDEX "savings_coach_reviews_action_month_account_revision_key" ON "savings_coach_reviews"("action_month", "account_revision");
