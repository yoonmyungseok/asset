import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";

const TARGET_MIGRATION = "20270102142305_add_group_card_and_exclude_from_stats";

describe("S1 모임카드(is_group_card)·지출제외(exclude_from_stats) 마이그레이션 무결성", () => {
  it("기존 카드·거래·태그 데이터가 마이그레이션 적용 후에도 손실 없이 보존되고 기본값 false로 채워진다", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "asset-group-card-mig-"));
    const dbPath = path.join(tmpDir, "pre-migration.db");
    const db = new Database(dbPath);

    try {
      db.pragma("foreign_keys = ON");

      const migrationDir = path.resolve("prisma/migrations");
      const allMigrations = fs
        .readdirSync(migrationDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();

      const targetIndex = allMigrations.indexOf(TARGET_MIGRATION);
      expect(targetIndex).toBeGreaterThan(0);

      for (const name of allMigrations.slice(0, targetIndex)) {
        const sql = fs.readFileSync(path.join(migrationDir, name, "migration.sql"), "utf8");
        db.exec(sql);
      }

      db.exec(`
        INSERT INTO "account_types" ("id", "code", "name", "category") VALUES (1, 'CHECKING', '입출금', 'cash');
        INSERT INTO "accounts" ("id", "account_type_id", "name", "cash_balance") VALUES (1, 1, '주거래', 500000);
        INSERT INTO "cards" ("id", "name", "card_type", "linked_account_id", "is_active") VALUES (1, '개인체크', 'debit', 1, 1);
        INSERT INTO "categories" ("id", "name", "type") VALUES (1, '식비', 'expense');
        INSERT INTO "payment_methods" ("id", "name") VALUES (1, '카드');
        INSERT INTO "tags" ("id", "name") VALUES (1, '전통시장');
        INSERT INTO "ledger_transactions"
          ("id", "transaction_date", "type", "amount", "category_id", "payment_method_id", "account_id", "card_id", "merchant", "is_fixed", "created_at")
        VALUES
          (10, '2027-01-01T00:00:00.000Z', 'expense', 15000, 1, 1, 1, 1, '시장마트', 0, '2027-01-01T03:00:00.000Z');
        INSERT INTO "ledger_transaction_tags" ("ledger_transaction_id", "tag_id") VALUES (10, 1);
      `);

      const targetSql = fs.readFileSync(
        path.join(migrationDir, TARGET_MIGRATION, "migration.sql"),
        "utf8",
      );
      db.exec(targetSql);

      const cards = db
        .prepare(`SELECT id, name, card_type, is_group_card, linked_account_id FROM cards`)
        .all() as Array<Record<string, unknown>>;
      expect(cards).toHaveLength(1);
      expect(cards[0]).toMatchObject({
        id: 1,
        name: "개인체크",
        card_type: "debit",
        is_group_card: 0,
        linked_account_id: 1,
      });

      const txs = db
        .prepare(
          `SELECT id, type, amount, card_id, exclude_from_stats, merchant FROM ledger_transactions`,
        )
        .all() as Array<Record<string, unknown>>;
      expect(txs).toHaveLength(1);
      expect(txs[0]).toMatchObject({
        id: 10,
        type: "expense",
        amount: 15000,
        card_id: 1,
        exclude_from_stats: 0,
        merchant: "시장마트",
      });

      const tagLinks = db
        .prepare(`SELECT ledger_transaction_id, tag_id FROM ledger_transaction_tags`)
        .all();
      expect(tagLinks).toHaveLength(1);

      const fkErrors = db.pragma("foreign_key_check") as unknown[];
      expect(fkErrors).toEqual([]);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
