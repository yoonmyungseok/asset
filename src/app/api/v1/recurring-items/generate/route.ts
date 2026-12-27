import { apiError } from "@/lib/api-error";

/** 정기 항목은 조회용이므로 기존 생성 요청을 명시적으로 거부한다. */
export async function POST() {
  return apiError(410, "정기 항목은 가계부 거래를 생성하지 않습니다.");
}
