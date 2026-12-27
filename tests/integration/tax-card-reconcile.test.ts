import { deflateRawSync } from "node:zlib";

import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { POST as reconcilePost } from "@/app/api/v1/tax/reconcile/route";
import { prisma } from "@/lib/db";
import { taxReconcileResponseSchema } from "@/lib/validations/tax";

import { runTaxCardSeed } from "../../prisma/seed";

const YEAR = 2027;

function buildMinimalXlsx(rows: Array<Array<string | number>>): Buffer {
  const shared: string[] = [];
  const rowXml = rows
    .map((row, rIdx) => {
      const cells = row
        .map((cell, cIdx) => {
          const ref = `${String.fromCharCode(65 + cIdx)}${rIdx + 1}`;
          if (typeof cell === "number") {
            return `<c r="${ref}"><v>${cell}</v></c>`;
          }
          const idx = shared.length;
          shared.push(cell);
          return `<c r="${ref}" t="s"><v>${idx}</v></c>`;
        })
        .join("");
      return `<row r="${rIdx + 1}">${cells}</row>`;
    })
    .join("");

  const files = [
    {
      name: "xl/worksheets/sheet1.xml",
      content: `<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData>${rowXml}</sheetData></worksheet>`,
    },
    {
      name: "xl/sharedStrings.xml",
      content: `<?xml version="1.0" encoding="UTF-8"?><sst>${shared
        .map((s) => `<si><t>${s}</t></si>`)
        .join("")}</sst>`,
    },
    {
      name: "xl/workbook.xml",
      content:
        '<?xml version="1.0" encoding="UTF-8"?><workbook><sheets><sheet name="간소화" sheetId="1" r:id="rId1"/></sheets></workbook>',
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      content:
        '<?xml version="1.0" encoding="UTF-8"?><Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    },
  ];

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, "utf-8");
    const rawBuf = Buffer.from(file.content, "utf-8");
    const compBuf = deflateRawSync(rawBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    localParts.push(local, nameBuf, compBuf);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + compBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

async function seedSampleTransactions() {
  await runTaxCardSeed(prisma);

  const food =
    (await prisma.category.findFirst({ where: { name: "외식" } })) ??
    (await prisma.category.create({
      data: { name: "외식", type: "expense", sort_order: 0, is_active: true },
    }));
  const cardMethod = await prisma.paymentMethod.upsert({
    where: { name: "카드" },
    update: {},
    create: { name: "카드" },
  });
  const transferMethod = await prisma.paymentMethod.upsert({
    where: { name: "계좌이체" },
    update: {},
    create: { name: "계좌이체" },
  });
  const credit = await prisma.card.create({
    data: { name: "메인신용", card_type: "credit" },
  });
  const debit = await prisma.card.create({
    data: { name: "체크카드", card_type: "debit" },
  });
  const marketTag = await prisma.tag.upsert({
    where: { name: "전통시장" },
    update: {},
    create: { name: "전통시장" },
  });

  // 신용 1,000만, 체크 400만, 전통시장 50만, 계좌이체 미분류 30만
  await prisma.ledgerTransaction.create({
    data: {
      transaction_date: new Date(`${YEAR}-02-10T00:00:00.000Z`),
      type: "expense",
      amount: 10_000_000,
      category_id: food.id,
      payment_method_id: cardMethod.id,
      card_id: credit.id,
    },
  });
  await prisma.ledgerTransaction.create({
    data: {
      transaction_date: new Date(`${YEAR}-04-15T00:00:00.000Z`),
      type: "expense",
      amount: 4_000_000,
      category_id: food.id,
      payment_method_id: cardMethod.id,
      card_id: debit.id,
    },
  });
  const marketTx = await prisma.ledgerTransaction.create({
    data: {
      transaction_date: new Date(`${YEAR}-05-20T00:00:00.000Z`),
      type: "expense",
      amount: 500_000,
      category_id: food.id,
      payment_method_id: cardMethod.id,
      card_id: credit.id,
    },
  });
  await prisma.ledgerTransactionTag.create({
    data: { ledger_transaction_id: marketTx.id, tag_id: marketTag.id },
  });
  await prisma.ledgerTransaction.create({
    data: {
      transaction_date: new Date(`${YEAR}-06-01T00:00:00.000Z`),
      type: "expense",
      amount: 300_000,
      category_id: food.id,
      payment_method_id: transferMethod.id,
      card_id: null,
    },
  });
}

function buildUploadRequest(year: string, file: File): NextRequest {
  const form = new FormData();
  form.append("year", year);
  form.append("file", file);
  return new NextRequest("http://localhost:4000/api/v1/tax/reconcile", {
    method: "POST",
    body: form,
  });
}

describe("POST /api/v1/tax/reconcile", () => {
  it("샘플 .xlsx 업로드 시 유형별 대사 결과를 반환하고 ±1% 이내를 통과한다", async () => {
    await seedSampleTransactions();

    const xlsxBuf = buildMinimalXlsx([
      ["구분", "사용구분", "공제대상금액"],
      ["신용카드", "일반", 10_050_000], // 앱 1,000만 (-0.50% 이내)
      ["직불카드", "일반", 4_000_000], // 일치
      ["신용카드", "전통시장", 500_000], // 일치
      ["합계", "", 14_550_000],
    ]);

    const file = new File([new Uint8Array(xlsxBuf)], "hometax-2027.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const res = await reconcilePost(buildUploadRequest(String(YEAR), file));
    expect(res.status).toBe(200);

    const parsed = taxReconcileResponseSchema.parse(await res.json());
    expect(parsed.year).toBe(YEAR);
    expect(parsed.file_format).toBe("xlsx");
    expect(parsed.overall_within_tolerance).toBe(true);
    expect(parsed.total.within_tolerance).toBe(true);
    expect(parsed.app_unmapped_count).toBe(1);
    expect(Number(parsed.app_unmapped_total)).toBe(300_000);
    // 미분류 지출 안내는 경고 후보에 포함된다.
    expect(parsed.discrepancy_causes.some((c) => c.code === "UNMAPPED")).toBe(true);
  });

  it("샘플 CSV에서 차이 ±1% 초과 시 불일치와 원인 후보를 반환한다", async () => {
    await seedSampleTransactions();

    const csv = [
      "구분,사용구분,공제대상금액",
      "신용카드,일반,10000000",
      "직불카드,일반,4000000",
      "현금영수증,일반,300000", // 앱에서 #현금영수증 태그 누락(미분류 30만)
      "신용카드,전통시장,500000",
      "신용카드,도서공연,200000", // 앱에 없음
    ].join("\n");

    const file = new File([csv], "hometax-2027.csv", { type: "text/csv" });
    const res = await reconcilePost(buildUploadRequest(String(YEAR), file));
    expect(res.status).toBe(200);

    const parsed = taxReconcileResponseSchema.parse(await res.json());
    expect(parsed.overall_within_tolerance).toBe(false);
    expect(parsed.by_code.find((r) => r.code === "DEBIT_CASH")?.status).toBe("mismatch");
    expect(parsed.by_code.find((r) => r.code === "BOOK_PERF")?.status).toBe("mismatch");
    expect(parsed.discrepancy_causes.map((c) => c.code)).toEqual(
      expect.arrayContaining(["UNMAPPED", "DEBIT_CASH", "BOOK_PERF"]),
    );
  });

  it("잘못된 확장자나 연도는 400 오류를 반환한다", async () => {
    await runTaxCardSeed(prisma);

    const badExtFile = new File(["hello"], "notes.txt", { type: "text/plain" });
    const res1 = await reconcilePost(buildUploadRequest(String(YEAR), badExtFile));
    expect(res1.status).toBe(400);

    const okFile = new File(["구분,금액\n신용카드,1000\n"], "ok.csv", {
      type: "text/csv",
    });
    const res2 = await reconcilePost(buildUploadRequest("1999", okFile));
    expect(res2.status).toBe(400);
  });
});
