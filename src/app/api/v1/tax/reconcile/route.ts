import type { NextRequest } from "next/server";

import { handleRouteError, jsonOk } from "@/lib/api/route-utils";
import { prisma } from "@/lib/db";
import { ServiceError } from "@/lib/service-error";
import { MAX_HOMETAX_FILE_BYTES } from "@/lib/services/hometax-excel-parser";
import { reconcileTaxCardWithHometax } from "@/lib/services/tax-card-reconcile";

const ALLOWED_EXTENSIONS = [".xlsx", ".csv", ".xls", ".tsv"];

function isAllowedFileName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export async function POST(request: NextRequest) {
  try {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      throw new ServiceError(
        400,
        "multipart/form-data 형식으로 파일(file)과 귀속연도(year)를 전송해 주세요.",
      );
    }

    const rawYear = formData.get("year");
    const yearStr = typeof rawYear === "string" ? rawYear.trim() : "";
    if (!/^\d{4}$/.test(yearStr)) {
      throw new ServiceError(400, "귀속연도(year)는 2000~2100 사이의 정수여야 합니다.");
    }
    const year = Number.parseInt(yearStr, 10);
    if (year < 2000 || year > 2100) {
      throw new ServiceError(400, "귀속연도(year)는 2000~2100 사이의 정수여야 합니다.");
    }

    const fileEntry = formData.get("file");
    if (!(fileEntry instanceof File)) {
      throw new ServiceError(400, "홈택스 간소화 자료 파일(file)을 업로드해 주세요.");
    }
    if (!fileEntry.name || !isAllowedFileName(fileEntry.name)) {
      throw new ServiceError(
        400,
        "지원하는 파일 형식은 .xlsx, .csv, .xls(HTML 표)입니다.",
      );
    }
    if (fileEntry.size > MAX_HOMETAX_FILE_BYTES) {
      throw new ServiceError(400, "파일 크기는 최대 10MB까지 업로드할 수 있습니다.");
    }

    const buffer = Buffer.from(await fileEntry.arrayBuffer());
    const result = await reconcileTaxCardWithHometax(prisma, year, {
      name: fileEntry.name,
      buffer,
    });
    return jsonOk(result);
  } catch (error) {
    return handleRouteError(error);
  }
}
