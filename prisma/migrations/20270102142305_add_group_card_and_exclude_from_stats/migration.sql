-- AlterTable
ALTER TABLE "cards" ADD COLUMN "is_group_card" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ledger_transactions" ADD COLUMN "exclude_from_stats" BOOLEAN NOT NULL DEFAULT false;
