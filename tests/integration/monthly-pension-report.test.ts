import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";

import { prisma } from "@/lib/db";
import {
  REPORT_DISCLAIMER,
  runMonthlyReport,
} from "../../scripts/monthly-pension-report";
import { getAccountTypeId } from "../helpers/seed-ids";

describe("runMonthlyReport (M4-5)", () => {
  it("목표가 없으면 NO_TARGETS 리포트를 파일로 쓴다", async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "pension-report-"));
    try {
      const result = await runMonthlyReport({
        year: 2027,
        month: 1,
        dryRun: false,
        outDir,
      });
      expect(result.filePath).toBe(path.join(outDir, "pension-report-2027-01.md"));
      const body = fs.readFileSync(result.filePath!, "utf8");
      expect(body).toContain("NO_TARGETS");
      expect(body).toContain("NO_DATA");
      expect(body).toContain(REPORT_DISCLAIMER);
      expect(result.summary).toContain("accounts=0");
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  it("목표가 있으면 계좌별 수치를 포함한 리포트를 쓴다", async () => {
    const typeId = await getAccountTypeId("BROKERAGE");
    const account = await prisma.account.create({
      data: { account_type_id: typeId, name: "리포트 계좌", cash_balance: 10_000_000 },
    });
    await prisma.accountTargetAllocation.create({
      data: {
        account_id: account.id,
        target_weight_percent: 100,
        tolerance_band_percent: 5,
      },
    });
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "pension-report-"));
    try {
      const result = await runMonthlyReport({
        year: 2027,
        month: 2,
        dryRun: false,
        outDir,
      });
      const body = fs.readFileSync(result.filePath!, "utf8");
      expect(body).toContain("리포트 계좌: 목표 100%");
      expect(body).toContain("현재 비중 100%");
      expect(body).toContain("밴드 내");
      expect(result.summary).toContain("accounts=1");
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });

  it("dry-run에서는 파일을 쓰지 않는다", async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "pension-report-"));
    try {
      const result = await runMonthlyReport({
        year: 2027,
        month: 3,
        dryRun: true,
        outDir,
      });
      expect(result.filePath).toBeNull();
      expect(fs.readdirSync(outDir)).toEqual([]);
    } finally {
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  });
});
