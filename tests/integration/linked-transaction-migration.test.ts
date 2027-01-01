import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";

const TARGET_MIGRATION = "20270101120000_add_ledger_linked_transaction";

describe("S1 linked_transaction_id 마이그레이션 및 외래키 무결성", () => {
  it("이전 마이그레이션 상태의 기존 거래·태그 데이터가 신규 마이그레이션 적용 후에도 손실 없이 보존된다", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "asset-s1-mig-"));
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

      // 1) 신규 마이그레이션 직전까지 모두 적용
      for (const name of allMigrations.slice(0, targetIndex)) {
        const sql = fs.readFileSync(path.join(migrationDir, name, "migration.sql"), "utf8");
        db.exec(sql);
      }

      // 2) 기존 데이터(카테고리·계좌·결제수단·거래 2건·태그 연결) 삽입
      db.exec(`
        INSERT INTO "account_types" ("id", "code", "name", "category") VALUES (1, 'CHECKING', '입출금', 'cash');
        INSERT INTO "accounts" ("id", "account_type_id", "name", "cash_balance") VALUES (1, 1, '주거래', 500000);
        INSERT INTO "categories" ("id", "name", "type") VALUES (1, '식비', 'expense');
        INSERT INTO "categories" ("id", "name", "type") VALUES (2, '반환입금', 'income');
        INSERT INTO "payment_methods" ("id", "name") VALUES (1, '계좌이체');
        INSERT INTO "tags" ("id", "name") VALUES (1, '더치페이');
        INSERT INTO "ledger_transactions"
          ("id", "transaction_date", "type", "amount", "category_id", "payment_method_id", "account_id", "merchant", "memo", "is_fixed", "created_at")
        VALUES
          (10, '2026-12-31T00:00:00.000Z', 'expense', 20000, 1, 1, 1, '점심식당', '팀 점심', 0, '2026-12-31T03:00:00.000Z'),
          (11, '2027-01-02T00:00:00.000Z', 'reimbursement_in', 10000, 2, NULL, 1, '홍길동', '정산 입금', 0, '2027-01-02T04:00:00.000Z');
        INSERT INTO "ledger_transaction_tags" ("ledger_transaction_id", "tag_id") VALUES (10, 1);
      `);

      // 3) 신규 마이그레이션 적용
      const targetSql = fs.readFileSync(
        path.join(migrationDir, TARGET_MIGRATION, "migration.sql"),
        "utf8",
      );
      db.exec(targetSql);

      // 4) 기존 데이터 보존 및 신규 컬럼 NULL 확인
      const rows = db
        .prepare(
          `SELECT id, transaction_date, type, amount, category_id, payment_method_id, account_id, linked_transaction_id, merchant, memo, is_fixed, created_at
           FROM ledger_transactions ORDER BY id ASC`,
        )
        .all() as Array<Record<string, unknown>>;

      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        id: 10,
        transaction_date: "2026-12-31T00:00:00.000Z",
        type: "expense",
        amount: 20000,
        category_id: 1,
        payment_method_id: 1,
        account_id: 1,
        linked_transaction_id: null,
        merchant: "점심식당",
        memo: "팀 점심",
        is_fixed: 0,
        created_at: "2026-12-31T03:00:00.000Z",
      });
      expect(rows[1]).toMatchObject({
        id: 11,
        type: "reimbursement_in",
        amount: 10000,
        linked_transaction_id: null,
      });

      // 5) ledger_transaction_tags 보존 및 전체 외래키 무결성 검증
      const tagLinks = db
        .prepare("SELECT ledger_transaction_id, tag_id FROM ledger_transaction_tags")
        .all();
      expect(tagLinks).toEqual([{ ledger_transaction_id: 10, tag_id: 1 }]);

      const fkErrors = db.pragma("foreign_key_check") as unknown[];
      expect(fkErrors).toEqual([]);

      // 6) 인덱스 생성 확인
      const indexes = db.pragma("index_list('ledger_transactions')") as Array<{ name: string }>;
      expect(indexes.some((idx) => idx.name === "ledger_transactions_linked_transaction_id_idx")).toBe(
        true,
      );

      // 7) SQLite 수준 FK 제약 검증: 미존재 원거래 참조 거부
      expect(() => {
        db.prepare(
          `INSERT INTO "ledger_transactions"
            ("transaction_date", "type", "amount", "category_id", "linked_transaction_id")
           VALUES ('2027-01-03T00:00:00.000Z', 'reimbursement_in', 5000, 2, 999999)`,
        ).run();
      }).toThrow();

      // 8) SQLite 수준 ON DELETE SET NULL 검증
      db.prepare("UPDATE ledger_transactions SET linked_transaction_id = 10 WHERE id = 11").run();
      db.prepare("DELETE FROM ledger_transaction_tags WHERE ledger_transaction_id = 10").run();
      db.prepare("DELETE FROM ledger_transactions WHERE id = 10").run();

      const remaining = db
        .prepare("SELECT id, linked_transaction_id, amount FROM ledger_transactions WHERE id = 11")
        .get() as { id: number; linked_transaction_id: number | null; amount: number };
      expect(remaining).toEqual({ id: 11, linked_transaction_id: null, amount: 10000 });
      expect(db.pragma("foreign_key_check")).toEqual([]);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("Prisma Client로 1:N 분할 정산 연결·조회 및 원거래 삭제 시 SetNull이 정상 동작한다", async () => {
    const expenseCategory = await prisma.category.findFirstOrThrow({
      where: { type: "expense", parent_id: null },
    });
    const incomeCategory = await prisma.category.findFirstOrThrow({
      where: { type: "income", parent_id: null },
    });

    const parent = await prisma.ledgerTransaction.create({
      data: {
        transaction_date: new Date("2027-01-10T00:00:00.000Z"),
        type: "expense",
        amount: 30000,
        category_id: expenseCategory.id,
        merchant: "모임 식당",
      },
    });

    const s1 = await prisma.ledgerTransaction.create({
      data: {
        transaction_date: new Date("2027-01-10T00:00:00.000Z"),
        type: "reimbursement_in",
        amount: 10000,
        category_id: incomeCategory.id,
        linked_transaction_id: parent.id,
      },
    });
    const s2 = await prisma.ledgerTransaction.create({
      data: {
        transaction_date: new Date("2027-02-01T00:00:00.000Z"),
        type: "reimbursement_in",
        amount: 10000,
        category_id: incomeCategory.id,
        linked_transaction_id: parent.id,
      },
    });

    const loadedParent = await prisma.ledgerTransaction.findUniqueOrThrow({
      where: { id: parent.id },
      include: { settlements: { orderBy: { id: "asc" } } },
    });
    expect(loadedParent.settlements.map((row) => row.id)).toEqual([s1.id, s2.id]);

    const loadedChild = await prisma.ledgerTransaction.findUniqueOrThrow({
      where: { id: s1.id },
      include: { linked_transaction: true },
    });
    expect(loadedChild.linked_transaction?.id).toBe(parent.id);

    // 존재하지 않는 원거래 FK 지정 시 오류
    await expect(
      prisma.ledgerTransaction.create({
        data: {
          transaction_date: new Date("2027-01-12T00:00:00.000Z"),
          type: "reimbursement_in",
          amount: 5000,
          category_id: incomeCategory.id,
          linked_transaction_id: 999999,
        },
      }),
    ).rejects.toThrow();

    // 원거래 삭제 시 연결된 정산은 삭제되지 않고 linked_transaction_id만 null로 전환
    await prisma.ledgerTransaction.delete({ where: { id: parent.id } });

    const afterDelete = await prisma.ledgerTransaction.findMany({
      where: { id: { in: [s1.id, s2.id] } },
      orderBy: { id: "asc" },
    });
    expect(afterDelete).toHaveLength(2);
    expect(afterDelete.map((row) => row.linked_transaction_id)).toEqual([null, null]);
  });
});
