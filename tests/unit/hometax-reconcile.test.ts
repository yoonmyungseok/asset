import { deflateRawSync } from "node:zlib";

import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";

import {
  classifyHometaxText,
  parseHometaxFile,
  parseKoreanAmount,
} from "@/lib/services/hometax-excel-parser";
import { compareTaxCardWithHometax } from "@/lib/services/tax-card-reconcile";

/**
 * 테스트용 표준 ZIP(.xlsx) 바이너리를 생성한다 (Deflate 압축).
 */
function buildZip(files: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, "utf-8");
    const rawBuf = Buffer.from(file.content, "utf-8");
    const compBuf = deflateRawSync(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(0, 14);
    localHeader.writeUInt32LE(compBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(0, 16);
    centralHeader.writeUInt32LE(compBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildSampleXlsx(sheets: Array<{ name: string; rows: Array<Array<string | number>> }>): Buffer {
  const sharedStrings: string[] = [];
  const sharedIndex = new Map<string, number>();
  const getSharedIdx = (text: string) => {
    const existing = sharedIndex.get(text);
    if (existing !== undefined) return existing;
    const idx = sharedStrings.length;
    sharedStrings.push(text);
    sharedIndex.set(text, idx);
    return idx;
  };

  const files: Array<{ name: string; content: string }> = [];
  const wbSheets: string[] = [];
  const rels: string[] = [];

  sheets.forEach((sheet, idx) => {
    const num = idx + 1;
    wbSheets.push(`<sheet name="${escapeXml(sheet.name)}" sheetId="${num}" r:id="rId${num}"/>`);
    rels.push(
      `<Relationship Id="rId${num}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${num}.xml"/>`,
    );

    const rowXml = sheet.rows
      .map((row, rIdx) => {
        const cells = row
          .map((cell, cIdx) => {
            const colLetter = String.fromCharCode(65 + cIdx);
            const ref = `${colLetter}${rIdx + 1}`;
            if (typeof cell === "number") {
              return `<c r="${ref}"><v>${cell}</v></c>`;
            }
            const sIdx = getSharedIdx(cell);
            return `<c r="${ref}" t="s"><v>${sIdx}</v></c>`;
          })
          .join("");
        return `<row r="${rIdx + 1}">${cells}</row>`;
      })
      .join("");

    files.push({
      name: `xl/worksheets/sheet${num}.xml`,
      content: `<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData>${rowXml}</sheetData></worksheet>`,
    });
  });

  files.push({
    name: "xl/sharedStrings.xml",
    content: `<?xml version="1.0" encoding="UTF-8"?><sst>${sharedStrings
      .map((s) => `<si><t>${escapeXml(s)}</t></si>`)
      .join("")}</sst>`,
  });
  files.push({
    name: "xl/workbook.xml",
    content: `<?xml version="1.0" encoding="UTF-8"?><workbook><sheets>${wbSheets.join("")}</sheets></workbook>`,
  });
  files.push({
    name: "xl/_rels/workbook.xml.rels",
    content: `<?xml version="1.0" encoding="UTF-8"?><Relationships>${rels.join("")}</Relationships>`,
  });

  return buildZip(files);
}

describe("hometax excel parser", () => {
  it("금액 문자열(쉼표·원·괄호 음수·날짜 제외)을 정확히 파싱한다", () => {
    expect(parseKoreanAmount("1,234,500")?.toNumber()).toBe(1_234_500);
    expect(parseKoreanAmount("500,000원")?.toNumber()).toBe(500_000);
    expect(parseKoreanAmount("(50,000)")?.toNumber()).toBe(-50_000);
    expect(parseKoreanAmount("-12,000")?.toNumber()).toBe(-12_000);
    expect(parseKoreanAmount("2027-01-15")).toBeNull();
    expect(parseKoreanAmount("123-45-67890")).toBeNull();
  });

  it("텍스트에서 공제 유형을 우선순위에 따라 판별한다", () => {
    expect(classifyHometaxText("신용카드 / 전통시장")).toEqual({
      code: "MARKET",
      transitNotice: false,
    });
    expect(classifyHometaxText("신용카드 / 도서·공연·박물관")).toEqual({
      code: "BOOK_PERF",
      transitNotice: false,
    });
    expect(classifyHometaxText("직불카드등(일반)")).toEqual({
      code: "DEBIT_CASH",
      transitNotice: false,
    });
    expect(classifyHometaxText("현금영수증")).toEqual({
      code: "DEBIT_CASH",
      transitNotice: false,
    });
    expect(classifyHometaxText("신용카드 / 대중교통")).toEqual({
      code: "CREDIT",
      transitNotice: true,
    });
  });

  it("CSV 요약표와 합계 행 스킵·취소 음수를 파싱한다", () => {
    const csv = [
      "구분,사용구분,공제대상금액",
      '신용카드,일반,"10,000,000"',
      '신용카드,일반,"-200,000"',
      '직불카드,일반,"3,500,000원"',
      '현금영수증,일반,"1,500,000"',
      '신용카드,전통시장,"400,000"',
      '직불카드,도서공연,"300,000"',
      '합계,,"15,500,000"',
    ].join("\n");

    const parsed = parseHometaxFile(Buffer.from(csv, "utf-8"), "hometax-2027.csv");
    expect(parsed.format).toBe("csv");
    expect(parsed.parsedRowCount).toBe(6);
    expect(parsed.skippedRowCount).toBe(1);
    expect(parsed.totalsByCode.CREDIT.toNumber()).toBe(9_800_000);
    expect(parsed.totalsByCode.DEBIT_CASH.toNumber()).toBe(5_000_000);
    expect(parsed.totalsByCode.MARKET.toNumber()).toBe(400_000);
    expect(parsed.totalsByCode.BOOK_PERF.toNumber()).toBe(300_000);
    expect(parsed.totalAmount.toNumber()).toBe(15_500_000);
  });

  it("월별(1월~12월) 컬럼만 있는 표에서도 합계를 계산한다", () => {
    const csv = [
      "공제유형,1월,2월,3월",
      "신용카드,100000,200000,300000",
      "체크카드,50000,50000,100000",
    ].join("\n");

    const parsed = parseHometaxFile(Buffer.from(csv, "utf-8"), "monthly.csv");
    expect(parsed.totalsByCode.CREDIT.toNumber()).toBe(600_000);
    expect(parsed.totalsByCode.DEBIT_CASH.toNumber()).toBe(200_000);
  });

  it("표준 .xlsx(ZIP + sharedStrings + multi-sheet) 파일을 파싱한다", () => {
    const xlsx = buildSampleXlsx([
      {
        name: "신용카드",
        rows: [
          ["자료구분", "사용구분", "공제대상금액"],
          ["신용카드", "일반", 12_000_000],
          ["신용카드", "전통시장", 500_000],
          ["합계", "", 12_500_000],
        ],
      },
      {
        name: "현금영수증",
        rows: [
          ["사용구분", "사용금액"],
          ["일반", 2_000_000],
          ["도서공연", 300_000],
        ],
      },
    ]);

    const parsed = parseHometaxFile(xlsx, "hometax-2027.xlsx");
    expect(parsed.format).toBe("xlsx");
    expect(parsed.totalsByCode.CREDIT.toNumber()).toBe(12_000_000);
    expect(parsed.totalsByCode.MARKET.toNumber()).toBe(500_000);
    expect(parsed.totalsByCode.DEBIT_CASH.toNumber()).toBe(2_000_000);
    expect(parsed.totalsByCode.BOOK_PERF.toNumber()).toBe(300_000);
    expect(parsed.totalAmount.toNumber()).toBe(14_800_000);
  });

  it("HTML table 형식의 .xls 파일을 파싱하고 구형 바이너리 OLE2 .xls는 거부한다", () => {
    const html = `
      <html><body><table>
        <tr><th>구분</th><th>금액</th></tr>
        <tr><td>신용카드</td><td>1,000,000</td></tr>
        <tr><td>현금영수증</td><td>500,000</td></tr>
      </table></body></html>
    `;
    const parsed = parseHometaxFile(Buffer.from(html, "utf-8"), "hometax.xls");
    expect(parsed.format).toBe("html-xls");
    expect(parsed.totalsByCode.CREDIT.toNumber()).toBe(1_000_000);
    expect(parsed.totalsByCode.DEBIT_CASH.toNumber()).toBe(500_000);

    const ole2 = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00]);
    expect(() => parseHometaxFile(ole2, "legacy.xls")).toThrow(/구형 바이너리 .xls/);
  });

  it("2027년 삭제된 대중교통 항목에 대해 안내 경고를 기록한다", () => {
    const csv = [
      "결제수단,사용구분,금액",
      "신용카드,대중교통,120000",
      "신용카드,일반,1000000",
    ].join("\n");
    const parsed = parseHometaxFile(Buffer.from(csv, "utf-8"), "transit.csv");
    expect(parsed.totalsByCode.CREDIT.toNumber()).toBe(1_120_000);
    expect(parsed.warnings.some((w) => w.includes("대중교통 우대"))).toBe(true);
  });
});

describe("compareTaxCardWithHometax", () => {
  it("±1% 경계값(정확히 +1.00% 통과, +1.01% 불일치)을 정확히 판정한다", () => {
    const parsed = parseHometaxFile(
      Buffer.from("구분,금액\n신용카드,10000000\n체크카드,1000000\n", "utf-8"),
      "boundary.csv",
    );

    const withinResult = compareTaxCardWithHometax(
      {
        year: 2027,
        eligible_total: new Decimal(11_110_000),
        unmapped_count: 0,
        unmapped_total: new Decimal(0),
        by_code: [
          {
            code: "CREDIT",
            label: "신용카드",
            rate: 0.15,
            amount: new Decimal(10_100_000), // +1.00%
            deduction: new Decimal(0),
          },
          {
            code: "DEBIT_CASH",
            label: "체크카드·현금영수증",
            rate: 0.3,
            amount: new Decimal(1_010_000), // +1.00%
            deduction: new Decimal(0),
          },
        ],
      },
      parsed,
    );

    expect(withinResult.overall_within_tolerance).toBe(true);
    expect(withinResult.by_code.find((r) => r.code === "CREDIT")?.status).toBe(
      "within_tolerance",
    );
    expect(withinResult.total.within_tolerance).toBe(true);

    const overResult = compareTaxCardWithHometax(
      {
        year: 2027,
        eligible_total: new Decimal(11_101_000),
        unmapped_count: 0,
        unmapped_total: new Decimal(0),
        by_code: [
          {
            code: "CREDIT",
            label: "신용카드",
            rate: 0.15,
            amount: new Decimal(10_101_000), // +1.01%
            deduction: new Decimal(0),
          },
          {
            code: "DEBIT_CASH",
            label: "체크카드·현금영수증",
            rate: 0.3,
            amount: new Decimal(1_000_000),
            deduction: new Decimal(0),
          },
        ],
      },
      parsed,
    );

    expect(overResult.overall_within_tolerance).toBe(false);
    expect(overResult.by_code.find((r) => r.code === "CREDIT")?.status).toBe("mismatch");
  });

  it("태그 누락·미분류 지출 등 차이 원인을 자동으로 목록화한다", () => {
    const parsed = parseHometaxFile(
      Buffer.from(
        [
          "구분,사용구분,금액",
          "신용카드,일반,9500000",
          "신용카드,전통시장,500000",
          "현금영수증,일반,1000000",
        ].join("\n"),
        "utf-8",
      ),
      "causes.csv",
    );

    const result = compareTaxCardWithHometax(
      {
        year: 2027,
        eligible_total: new Decimal(10_000_000),
        unmapped_count: 2,
        unmapped_total: new Decimal(1_000_000),
        by_code: [
          {
            code: "CREDIT",
            label: "신용카드",
            rate: 0.15,
            amount: new Decimal(10_000_000), // 전통시장 50만이 신용카드로 잡혀 상쇄
            deduction: new Decimal(0),
          },
        ],
      },
      parsed,
    );

    expect(result.overall_within_tolerance).toBe(false);
    const causeCodes = result.discrepancy_causes.map((c) => c.code);
    expect(causeCodes).toContain("UNMAPPED");
    expect(causeCodes).toContain("MARKET");
    expect(causeCodes).toContain("DEBIT_CASH");
    expect(causeCodes).toContain("CREDIT");
    expect(
      result.discrepancy_causes.find((c) => c.code === "CREDIT")?.title,
    ).toContain("상쇄");
  });
});
