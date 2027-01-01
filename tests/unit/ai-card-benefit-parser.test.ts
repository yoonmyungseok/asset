import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CARD_BENEFIT_DRAFT_NOTICE,
  parseCardBenefitOutputJson,
  parseCardBenefitsDeterministic,
  parseCardBenefitsFromText,
} from "@/lib/ai/card-benefit-parser";
import { SanitizeViolationError } from "@/lib/ai/sanitize";
import { cardBenefitCreateSchema } from "@/lib/validations/card";
import {
  parseCardBenefitCliArgs,
  runParseCardBenefitsCli,
} from "../../scripts/parse-card-benefits";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "asset-card-benefit-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("ai/card-benefit-parser (Phase G5-1)", () => {
  it("extracts Zod-validated CardBenefitDraft[] via Gemini compatible with cardBenefitCreateSchema", async () => {
    const geminiGenerateImpl = vi.fn(async () =>
      JSON.stringify({
        benefits: [
          {
            category: "식비",
            title: "편의점 10% 결제일 할인",
            benefit_type: "discount",
            rate_or_amount: "10%",
            monthly_limit: "월 10,000원",
            min_spending: 300000,
            condition_text: "건당 1만원 이상 결제 시",
          },
          {
            category: "교통",
            title: "대중교통 5% 포인트 적립",
            benefit_type: "point",
            rate_or_amount: "5%",
            monthly_limit: "월 5,000원",
            min_spending: 300000,
            condition_text: null,
          },
        ],
      }),
    );

    const result = await parseCardBenefitsFromText(
      "편의점 10% 할인 (월 1만원 한도, 전월 실적 30만원 이상)\n대중교통 5% 적립 (월 5천원 한도)",
      {
        provider: "gemini",
        geminiApiKey: "AIzaSyTestDummyKey1234567890",
        geminiModels: ["gemini-helium"],
        geminiGenerateImpl,
      },
    );

    expect(geminiGenerateImpl).toHaveBeenCalledTimes(1);
    expect(result.source).toBe("gemini");
    expect(result.model).toBe("gemini-helium");
    expect(result.review_notice).toBe(CARD_BENEFIT_DRAFT_NOTICE);
    expect(result.benefits).toHaveLength(2);

    // DB 등록 API 스키마(`cardBenefitCreateSchema`)와 100% 호환 검증
    for (const draft of result.benefits) {
      expect(() => cardBenefitCreateSchema.parse(draft)).not.toThrow();
    }
  });

  it("blocks forbidden 6 categories (Fail-Closed) before calling external LLM", async () => {
    const geminiGenerateImpl = vi.fn(async () => '{"benefits":[]}');

    const forbiddenSamples = [
      "신한카드 편의점 10% 할인", // 금융사명
      "계좌번호 110-123-456789 결제 시 5% 할인", // 계좌번호
      "홍길동 전용 10% 캐시백", // 실명
      "주민번호 900101-1234567 확인 후 할인", // 주민번호
      "API키 AIzaSySecretKeyValue123456789012 포함 문구", // 비밀키
    ];

    for (const sample of forbiddenSamples) {
      await expect(
        parseCardBenefitsFromText(sample, {
          provider: "gemini",
          geminiApiKey: "AIzaSyTestDummyKey1234567890",
          guardContext: { redactNames: ["홍길동"] },
          geminiGenerateImpl,
        }),
      ).rejects.toThrow(SanitizeViolationError);
    }

    expect(geminiGenerateImpl).not.toHaveBeenCalled();
  });

  it("falls back across Gemini 429, short-circuits on 401 to Ollama, and falls back to deterministic template", async () => {
    // 1) 429 → 다음 Gemini 모델 성공
    const rateLimitThenOk = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("429 RESOURCE_EXHAUSTED"), { status: 429 }))
      .mockResolvedValueOnce(
        JSON.stringify({
          benefits: [
            {
              category: "카페",
              title: "커피 20% 할인",
              benefit_type: "discount",
              rate_or_amount: "20%",
              monthly_limit: "월 5,000원",
              min_spending: 300000,
              condition_text: null,
            },
          ],
        }),
      );

    const res1 = await parseCardBenefitsFromText("커피 20% 할인 (월 5,000원 한도)", {
      provider: "auto",
      geminiApiKey: "AIzaSyTestDummyKey1234567890",
      geminiModels: ["gemini-helium", "gemini-4-hydrogen"],
      geminiGenerateImpl: rateLimitThenOk,
    });
    expect(res1.source).toBe("gemini");
    expect(res1.model).toBe("gemini-4-hydrogen");
    expect(res1.attempted_models).toEqual(["gemini:gemini-helium", "gemini:gemini-4-hydrogen"]);

    // 2) 401 인증 오류 단락 → Ollama 미기동 → 결정적 템플릿 폴백
    const authFail = vi.fn().mockRejectedValue(Object.assign(new Error("401 API_KEY_INVALID"), { status: 401 }));
    const ollamaDown = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));

    const res2 = await parseCardBenefitsFromText(
      "- 편의점 10% 할인 (월 1만원 한도, 전월 실적 30만원 이상)\n- 대중교통 5% 캐시백 (월 5,000원 한도)",
      {
        provider: "auto",
        geminiApiKey: "AIzaSyInvalidKey1234567890",
        geminiModels: ["gemini-helium", "gemini-4-hydrogen"],
        geminiGenerateImpl: authFail,
        ollamaFetchImpl: ollamaDown as unknown as typeof fetch,
      },
    );

    expect(authFail).toHaveBeenCalledTimes(1); // 401 단락으로 두 번째 모델 미호출
    expect(res2.source).toBe("template");
    expect(res2.benefits).toHaveLength(2);
    expect(res2.benefits[0]).toMatchObject({
      category: "식비",
      benefit_type: "discount",
      min_spending: 300000,
    });
    expect(res2.benefits[1]).toMatchObject({
      category: "교통",
      benefit_type: "cashback",
    });
  });

  it("normalizes code-fenced JSON and deterministic fallback lines cleanly", () => {
    const fenced = '```json\n[{"category":"통신","title":"통신비 할인","benefit_type":"discount","rate_or_amount":"5,000원","monthly_limit":"","min_spending":"400,000원","condition_text":"   "}]\n```';
    const parsed = parseCardBenefitOutputJson(fenced);
    expect(parsed).toEqual([
      {
        category: "통신",
        title: "통신비 할인",
        benefit_type: "discount",
        rate_or_amount: "5,000원",
        monthly_limit: null,
        min_spending: 400000,
        condition_text: null,
      },
    ]);

    const det = parseCardBenefitsDeterministic(
      "[쇼핑] 온라인몰 1.5% 적립 (월 최대 2만원 한도, 전월 실적 50만원 이상)",
    );
    expect(det).toHaveLength(1);
    expect(det[0]).toMatchObject({
      category: "쇼핑",
      benefit_type: "point",
      monthly_limit: "월 2만원",
      min_spending: 500000,
    });
  });

  it("supports CLI args, --dry-run guard check, and --out JSON export without touching DB", async () => {
    const args = parseCardBenefitCliArgs([
      "--text",
      "편의점 10% 할인",
      "--provider",
      "template",
      "--dry-run",
    ]);
    expect(args).toEqual({
      filePath: undefined,
      inlineText: "편의점 10% 할인",
      outPath: undefined,
      provider: "template",
      dryRun: true,
    });

    const dryRes = await runParseCardBenefitsCli({
      rawText: "편의점 10% 할인 (월 1만원 한도)",
      dryRun: true,
    });
    expect(dryRes.dryRun).toBe(true);
    expect(dryRes.outputPayload.sanitize_guard).toBe("PASSED");

    const dir = createTempDir();
    const outPath = path.join(dir, "draft-benefits.json");
    const runRes = await runParseCardBenefitsCli({
      rawText: "편의점 10% 할인 (월 1만원 한도, 전월 실적 30만원 이상)",
      provider: "template",
      outPath,
    });

    expect(runRes.dryRun).toBe(false);
    expect(runRes.outPath).toBe(outPath);
    expect(runRes.benefits).toHaveLength(1);

    const saved = JSON.parse(readFileSync(outPath, "utf8")) as {
      count: number;
      benefits: unknown[];
    };
    expect(saved.count).toBe(1);
    expect(saved.benefits).toHaveLength(1);
  });
});
