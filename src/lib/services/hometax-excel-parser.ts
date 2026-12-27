import { inflateRawSync } from "node:zlib";

import Decimal from "decimal.js";

import type { TaxDeductionCode } from "@/lib/data/tax-card-rules-2027";
import { ServiceError } from "@/lib/service-error";

/** 업로드 파일 및 ZIP 압축 해제 안전 상한 (ZIP bomb 방어) */
export const MAX_HOMETAX_FILE_BYTES = 10 * 1024 * 1024; // 10MB
const MAX_ZIP_ENTRIES = 200;
const MAX_UNCOMPRESSED_ENTRY_BYTES = 20 * 1024 * 1024; // 20MB

export interface ParsedHometaxRow {
  sheet: string;
  rowNumber: number;
  rawLabel: string;
  code: TaxDeductionCode;
  amount: Decimal;
}

export interface ParsedHometaxResult {
  format: "xlsx" | "csv" | "html-xls";
  fileName: string;
  totalsByCode: Record<TaxDeductionCode, Decimal>;
  totalAmount: Decimal;
  parsedRowCount: number;
  skippedRowCount: number;
  rows: ParsedHometaxRow[];
  warnings: string[];
}

interface RawSheet {
  name: string;
  rows: string[][];
}

const ALL_CODES: readonly TaxDeductionCode[] = [
  "CREDIT",
  "DEBIT_CASH",
  "BOOK_PERF",
  "MARKET",
] as const;

function createEmptyTotals(): Record<TaxDeductionCode, Decimal> {
  return {
    CREDIT: new Decimal(0),
    DEBIT_CASH: new Decimal(0),
    BOOK_PERF: new Decimal(0),
    MARKET: new Decimal(0),
  };
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/g, "&");
}

function isZipBuffer(buffer: Buffer): boolean {
  return (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07) &&
    (buffer[3] === 0x04 || buffer[3] === 0x06 || buffer[3] === 0x08)
  );
}

function isLegacyOle2Buffer(buffer: Buffer): boolean {
  return (
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    buffer[4] === 0xa1 &&
    buffer[5] === 0xb1 &&
    buffer[6] === 0x1a &&
    buffer[7] === 0xe1
  );
}

function decodeTextBuffer(buffer: Buffer): string {
  // UTF-8 BOM 제거 후 우선 디코딩하고, 깨진 문자(U+FFFD)가 있으면 EUC-KR로 재시도한다.
  const sliced =
    buffer.length >= 3 &&
    buffer[0] === 0xef &&
    buffer[1] === 0xbb &&
    buffer[2] === 0xbf
      ? buffer.subarray(3)
      : buffer;
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(sliced);
  if (!utf8.includes("\uFFFD")) {
    return utf8;
  }
  try {
    return new TextDecoder("euc-kr", { fatal: false }).decode(sliced);
  } catch {
    return utf8;
  }
}

/**
 * 표준 ZIP 아카이브의 엔트리를 메모리에서 추출한다.
 * ZIP64는 대상 외(홈택스 간소화 엑셀은 일반 수 KB~수 MB 크기)이며,
 * 엔트리 수와 압축 해제 크기 상한으로 ZIP bomb을 차단한다.
 */
function extractZipEntries(buffer: Buffer): Map<string, Buffer> {
  // End of Central Directory (0x06054b50) 탐색 (코멘트 포함 최대 65557바이트 역탐색)
  const minEocdOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minEocdOffset; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new ServiceError(400, "유효한 .xlsx(ZIP) 파일이 아닙니다.");
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new ServiceError(400, "엑셀 파일 내부 항목 수가 허용 상한을 초과했습니다.");
  }

  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const entries = new Map<string, Buffer>();
  let cursor = cdOffset;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new ServiceError(400, "손상된 .xlsx 파일입니다(Central Directory 오류).");
    }

    const compression = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const fileName = buffer
      .subarray(cursor + 46, cursor + 46 + fileNameLen)
      .toString("utf-8");
    cursor += 46 + fileNameLen + extraLen + commentLen;

    if (fileName.endsWith("/")) {
      continue;
    }
    if (uncompressedSize > MAX_UNCOMPRESSED_ENTRY_BYTES) {
      throw new ServiceError(400, "엑셀 시트 크기가 허용 상한(20MB)을 초과했습니다.");
    }
    if (
      localHeaderOffset + 30 > buffer.length ||
      buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw new ServiceError(400, "손상된 .xlsx 파일입니다(Local Header 오류).");
    }

    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) {
      throw new ServiceError(400, "손상된 .xlsx 파일입니다(압축 데이터 범위 오류).");
    }

    const rawData = buffer.subarray(dataStart, dataEnd);
    let content: Buffer;
    if (compression === 0) {
      content = rawData;
    } else if (compression === 8) {
      content = inflateRawSync(rawData, { maxOutputLength: MAX_UNCOMPRESSED_ENTRY_BYTES });
    } else {
      throw new ServiceError(
        400,
        `지원하지 않는 .xlsx 압축 방식(${compression})입니다.`,
      );
    }
    entries.set(fileName, content);
  }

  return entries;
}

function columnLettersToIndex(letters: string): number {
  let index = 0;
  for (let i = 0; i < letters.length; i += 1) {
    index = index * 26 + (letters.charCodeAt(i) - 64);
  }
  return index - 1;
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRegex.exec(xml)) !== null) {
    const inner = siMatch[1];
    const parts: string[] = [];
    const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRegex.exec(inner)) !== null) {
      parts.push(decodeXmlEntities(tMatch[1]));
    }
    strings.push(parts.join(""));
  }
  return strings;
}

function parseWorksheetXml(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowRegex.exec(xml)) !== null) {
    const rowBody = rowMatch[1];
    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;
    let fallbackCol = 0;

    while ((cellMatch = cellRegex.exec(rowBody)) !== null) {
      const attrs = cellMatch[1] ?? "";
      const body = cellMatch[2] ?? "";

      const refMatch = /\br="([A-Z]+)\d+"/.exec(attrs);
      const colIndex = refMatch ? columnLettersToIndex(refMatch[1]) : fallbackCol;
      fallbackCol = colIndex + 1;

      const typeMatch = /\bt="([^"]+)"/.exec(attrs);
      const cellType = typeMatch ? typeMatch[1] : "";

      let value = "";
      if (cellType === "inlineStr") {
        const parts: string[] = [];
        const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tRegex.exec(body)) !== null) {
          parts.push(decodeXmlEntities(tMatch[1]));
        }
        value = parts.join("");
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
        if (vMatch) {
          const rawValue = decodeXmlEntities(vMatch[1]);
          if (cellType === "s") {
            const idx = Number.parseInt(rawValue, 10);
            value = Number.isFinite(idx) ? (sharedStrings[idx] ?? "") : "";
          } else {
            value = rawValue;
          }
        }
      }

      while (cells.length <= colIndex) {
        cells.push("");
      }
      cells[colIndex] = value.trim();
    }

    if (cells.some((c) => c !== "")) {
      rows.push(cells);
    }
  }

  return rows;
}

function parseXlsxSheets(buffer: Buffer): RawSheet[] {
  const entries = extractZipEntries(buffer);
  const sharedStringsBuf = entries.get("xl/sharedStrings.xml");
  const sharedStrings = sharedStringsBuf
    ? parseSharedStrings(sharedStringsBuf.toString("utf-8"))
    : [];

  const workbookBuf = entries.get("xl/workbook.xml");
  const relsBuf = entries.get("xl/_rels/workbook.xml.rels");

  const targetByRelId = new Map<string, string>();
  if (relsBuf) {
    const relsXml = relsBuf.toString("utf-8");
    const relRegex = /<Relationship\b([^>]+?)\/?>/g;
    let relMatch: RegExpExecArray | null;
    while ((relMatch = relRegex.exec(relsXml)) !== null) {
      const attrs = relMatch[1];
      const id = /\bId="([^"]+)"/.exec(attrs)?.[1];
      const target = /\bTarget="([^"]+)"/.exec(attrs)?.[1];
      if (id && target) {
        const normalized = target.startsWith("/")
          ? target.slice(1)
          : target.startsWith("xl/")
            ? target
            : `xl/${target}`;
        targetByRelId.set(id, normalized);
      }
    }
  }

  const sheets: RawSheet[] = [];
  if (workbookBuf) {
    const wbXml = workbookBuf.toString("utf-8");
    const sheetRegex = /<sheet\b([^>]+?)\/?>/g;
    let sheetMatch: RegExpExecArray | null;
    while ((sheetMatch = sheetRegex.exec(wbXml)) !== null) {
      const attrs = sheetMatch[1];
      const name = decodeXmlEntities(/\bname="([^"]+)"/.exec(attrs)?.[1] ?? "Sheet");
      const relId = /\br:id="([^"]+)"/.exec(attrs)?.[1];
      const path = relId ? targetByRelId.get(relId) : undefined;
      const sheetBuf = path ? entries.get(path) : undefined;
      if (sheetBuf) {
        sheets.push({
          name,
          rows: parseWorksheetXml(sheetBuf.toString("utf-8"), sharedStrings),
        });
      }
    }
  }

  // workbook.xml에서 못 찾았으면 xl/worksheets/sheet*.xml을 이름순으로 fallback 파싱한다.
  if (sheets.length === 0) {
    const fallbackPaths = [...entries.keys()]
      .filter((key) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(key))
      .sort();
    for (const path of fallbackPaths) {
      const buf = entries.get(path);
      if (buf) {
        sheets.push({
          name: path.split("/").pop() ?? "sheet",
          rows: parseWorksheetXml(buf.toString("utf-8"), sharedStrings),
        });
      }
    }
  }

  if (sheets.length === 0) {
    throw new ServiceError(400, "엑셀 파일에서 시트 데이터를 찾지 못했습니다.");
  }

  return sheets;
}

function parseCsvRows(text: string): string[][] {
  const firstNonEmptyLine = text
    .split(/\r?\n/)
    .find((line) => line.trim().length > 0);
  if (!firstNonEmptyLine) {
    return [];
  }

  // 쉼표보다 탭이 많으면 TSV로 처리한다.
  const tabCount = (firstNonEmptyLine.match(/\t/g) ?? []).length;
  const commaCount = (firstNonEmptyLine.match(/,/g) ?? []).length;
  const delimiter = tabCount > commaCount ? "\t" : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      row.push(cell.trim());
      if (row.some((c) => c !== "")) {
        rows.push(row);
      }
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c !== "")) {
    rows.push(row);
  }
  return rows;
}

function parseHtmlTableSheets(html: string): RawSheet[] {
  const rows: string[][] = [];
  const trRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trRegex.exec(html)) !== null) {
    const trBody = trMatch[1];
    const cells: string[] = [];
    const cellRegex = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRegex.exec(trBody)) !== null) {
      const stripped = decodeXmlEntities(
        cellMatch[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " "),
      ).trim();
      cells.push(stripped);
    }
    if (cells.some((c) => c !== "")) {
      rows.push(cells);
    }
  }
  return rows.length > 0 ? [{ name: "HTML", rows }] : [];
}

/**
 * 금액 문자열을 Decimal로 파싱한다.
 * 예: "1,234,500", "1,234,500원", "-50,000", "(50,000)"
 */
export function parseKoreanAmount(raw: string | undefined): Decimal | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "-" || trimmed === "₩-" || trimmed === "0원") {
    return trimmed === "0원" ? new Decimal(0) : null;
  }

  // 날짜(2027-01-01, 2027.01.01, 2027/01/01)나 전화번호/사업자번호는 금액이 아니다.
  if (/^\d{4}[-./]\d{1,2}[-./]\d{1,2}/.test(trimmed)) {
    return null;
  }
  if (/^\d{2,3}-\d{2,4}-\d{3,5}$/.test(trimmed)) {
    return null;
  }

  let negative = false;
  let cleaned = trimmed.replace(/[₩원,\s]/g, "");
  if (cleaned.startsWith("(") && cleaned.endsWith(")")) {
    negative = true;
    cleaned = cleaned.slice(1, -1);
  }
  if (!/^[+-]?\d+(\.\d+)?$/.test(cleaned)) {
    return null;
  }

  const value = new Decimal(cleaned);
  return negative ? value.negated() : value;
}

/**
 * 텍스트(결제수단·사용구분·시트명 결합)에서 2027년 귀속 공제 유형 코드를 판정한다.
 * - 전통시장 > 도서·공연·문화 > 직불/체크/현금영수증 > 신용카드 우선순위
 * - 대중교통 키워드는 2027년 법에서 우대가 삭제되었으므로 결제수단이 함께 있으면 해당 수단으로 분류하고
 *   `transitNotice` 플래그를 돌려준다.
 */
export function classifyHometaxText(text: string): {
  code: TaxDeductionCode | null;
  transitNotice: boolean;
} {
  const normalized = text.replace(/\s+/g, "").toLowerCase();
  const hasTransit = normalized.includes("대중교통");

  if (normalized.includes("전통시장") || normalized.includes("재래시장")) {
    return { code: "MARKET", transitNotice: false };
  }
  if (
    normalized.includes("도서") ||
    normalized.includes("공연") ||
    normalized.includes("박물관") ||
    normalized.includes("미술관") ||
    normalized.includes("문화") ||
    normalized.includes("영화") ||
    normalized.includes("체육") ||
    normalized.includes("수영장") ||
    normalized.includes("체력단련")
  ) {
    return { code: "BOOK_PERF", transitNotice: false };
  }
  if (
    normalized.includes("직불") ||
    normalized.includes("체크") ||
    normalized.includes("선불") ||
    normalized.includes("현금영수증") ||
    normalized.includes("현금")
  ) {
    return { code: "DEBIT_CASH", transitNotice: hasTransit };
  }
  if (normalized.includes("신용")) {
    return { code: "CREDIT", transitNotice: hasTransit };
  }
  return { code: null, transitNotice: hasTransit };
}

function isSummaryLabel(label: string): boolean {
  const compact = label.replace(/\s+/g, "");
  return /^(합계|총계|총합계|소계|계|전체합계|누계)$/.test(compact);
}

interface DetectedColumns {
  headerRowIndex: number;
  amountCol: number | null;
  monthCols: number[];
  labelCols: number[];
}

const AMOUNT_HEADER_PATTERNS = [
  /합계/,
  /총사용/,
  /사용금액/,
  /공제대상금액/,
  /공제대상/,
  /이용금액/,
  /결제금액/,
  /금액/,
];

const LABEL_HEADER_PATTERNS = [
  /공제유형/,
  /자료구분/,
  /결제수단/,
  /사용구분/,
  /항목/,
  /구분/,
  /유형/,
  /종류/,
  /카드종류/,
  /수단/,
];

function detectHeaderColumns(rows: string[][]): DetectedColumns {
  const maxScan = Math.min(rows.length, 15);
  let bestHeaderRow = -1;
  let bestScore = 0;
  let bestAmountCol: number | null = null;
  let bestMonthCols: number[] = [];
  let bestLabelCols: number[] = [];

  for (let r = 0; r < maxScan; r += 1) {
    const row = rows[r];
    let amountCol: number | null = null;
    const monthCols: number[] = [];
    const labelCols: number[] = [];

    for (let c = 0; c < row.length; c += 1) {
      const cell = row[c].replace(/\s+/g, "");
      if (!cell) continue;

      if (/^(1[0-2]|[1-9])월$/.test(cell)) {
        monthCols.push(c);
        continue;
      }
      if (LABEL_HEADER_PATTERNS.some((re) => re.test(cell))) {
        labelCols.push(c);
      }
      if (
        amountCol === null &&
        AMOUNT_HEADER_PATTERNS.some((re) => re.test(cell))
      ) {
        amountCol = c;
      }
    }

    const score =
      (amountCol !== null ? 3 : 0) +
      (monthCols.length >= 3 ? 3 : 0) +
      labelCols.length * 2;
    if (score > bestScore) {
      bestScore = score;
      bestHeaderRow = r;
      bestAmountCol = amountCol;
      bestMonthCols = monthCols;
      bestLabelCols = labelCols;
    }
  }

  return {
    headerRowIndex: bestHeaderRow,
    amountCol: bestAmountCol,
    monthCols: bestMonthCols,
    labelCols: bestLabelCols,
  };
}

function extractRowAmount(
  row: string[],
  detected: DetectedColumns,
): Decimal | null {
  if (detected.amountCol !== null && row[detected.amountCol] !== undefined) {
    const parsed = parseKoreanAmount(row[detected.amountCol]);
    if (parsed !== null) {
      return parsed;
    }
  }

  if (detected.monthCols.length > 0) {
    let sum = new Decimal(0);
    let found = false;
    for (const col of detected.monthCols) {
      const val = parseKoreanAmount(row[col]);
      if (val !== null) {
        sum = sum.plus(val);
        found = true;
      }
    }
    if (found) {
      return sum;
    }
  }

  // 헤더가 없는 단순 2~3열 표라면 오른쪽 끝에서부터 첫 유효 금액을 선택한다.
  for (let c = row.length - 1; c >= 0; c -= 1) {
    if (detected.labelCols.includes(c)) continue;
    const val = parseKoreanAmount(row[c]);
    if (val !== null) {
      return val;
    }
  }
  return null;
}

/**
 * 홈택스 간소화 자료 파일(.xlsx, .csv, HTML .xls)을 파싱해 공제 유형별 금액을 집계한다.
 */
export function parseHometaxFile(
  buffer: Buffer,
  fileName: string,
): ParsedHometaxResult {
  if (buffer.length === 0) {
    throw new ServiceError(400, "업로드된 파일이 비어 있습니다.");
  }
  if (buffer.length > MAX_HOMETAX_FILE_BYTES) {
    throw new ServiceError(400, "파일 크기는 최대 10MB까지 업로드할 수 있습니다.");
  }
  if (isLegacyOle2Buffer(buffer)) {
    throw new ServiceError(
      400,
      "구형 바이너리 .xls 파일은 지원하지 않습니다. 엑셀에서 .xlsx 또는 .csv로 다시 저장해 업로드해 주세요.",
    );
  }

  let format: ParsedHometaxResult["format"];
  let sheets: RawSheet[];

  if (isZipBuffer(buffer)) {
    format = "xlsx";
    sheets = parseXlsxSheets(buffer);
  } else {
    const text = decodeTextBuffer(buffer);
    if (/<table\b/i.test(text) && /<tr\b/i.test(text)) {
      format = "html-xls";
      sheets = parseHtmlTableSheets(text);
    } else {
      format = "csv";
      const rows = parseCsvRows(text);
      sheets = rows.length > 0 ? [{ name: "CSV", rows }] : [];
    }
  }

  if (sheets.length === 0) {
    throw new ServiceError(400, "파일에서 표 데이터를 찾지 못했습니다.");
  }

  const totalsByCode = createEmptyTotals();
  const parsedRows: ParsedHometaxRow[] = [];
  const warnings: string[] = [];
  let skippedRowCount = 0;
  let transitWarned = false;

  for (const sheet of sheets) {
    const detected = detectHeaderColumns(sheet.rows);
    const startIndex = detected.headerRowIndex >= 0 ? detected.headerRowIndex + 1 : 0;

    for (let r = startIndex; r < sheet.rows.length; r += 1) {
      const row = sheet.rows[r];
      if (!row.some((c) => c !== "")) {
        continue;
      }

      // 합계/소계 행은 중복 집계를 방지하기 위해 건너뛴다.
      const firstCells =
        detected.labelCols.length > 0
          ? detected.labelCols.map((col) => row[col] ?? "").filter(Boolean)
          : row.filter((c) => c !== "" && parseKoreanAmount(c) === null);
      if (firstCells.some((cell) => isSummaryLabel(cell))) {
        skippedRowCount += 1;
        continue;
      }

      const rawLabel = firstCells.join(" / ").trim();
      const amount = extractRowAmount(row, detected);
      if (amount === null) {
        skippedRowCount += 1;
        continue;
      }

      // 행 텍스트 우선, 부족하면 시트명까지 결합해 공제 유형을 판정한다.
      let classification = classifyHometaxText(rawLabel);
      if (classification.code === null && sheet.name) {
        classification = classifyHometaxText(`${sheet.name} ${rawLabel}`);
      }

      if (classification.transitNotice && !transitWarned) {
        transitWarned = true;
        warnings.push(
          "2027년 귀속부터 대중교통 우대(40%)가 삭제되었습니다. 대중교통 항목은 결제수단이 명시된 경우에만 해당 수단(신용/체크)에 합산되며, 결제수단이 없는 대중교통 행은 비교에서 제외됩니다.",
        );
      }

      if (classification.code === null) {
        skippedRowCount += 1;
        if (rawLabel) {
          warnings.push(
            `[${sheet.name} ${r + 1}행] 공제 유형을 판별할 수 없어 제외됨: "${rawLabel}" (${amount.toFixed(0)}원)`,
          );
        }
        continue;
      }

      totalsByCode[classification.code] = totalsByCode[classification.code].plus(amount);
      parsedRows.push({
        sheet: sheet.name,
        rowNumber: r + 1,
        rawLabel: rawLabel || sheet.name,
        code: classification.code,
        amount,
      });
    }
  }

  if (parsedRows.length === 0) {
    throw new ServiceError(
      400,
      "홈택스 신용카드·체크카드·현금영수증·전통시장·도서공연 사용액 행을 찾지 못했습니다. 헤더와 항목명을 확인해 주세요.",
    );
  }

  const totalAmount = ALL_CODES.reduce(
    (sum, code) => sum.plus(totalsByCode[code]),
    new Decimal(0),
  );

  return {
    format,
    fileName,
    totalsByCode,
    totalAmount,
    parsedRowCount: parsedRows.length,
    skippedRowCount,
    rows: parsedRows,
    warnings,
  };
}
