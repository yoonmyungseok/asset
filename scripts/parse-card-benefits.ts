/**
 * 공개 카드 혜택 안내 텍스트 → `card_benefits` 등록용 초안 JSON CLI (Phase G5-1).
 *
 * DB에 직접 쓰지 않으며, 금지 6대 항목 보안 가드와 Zod 검증을 통과한 초안 JSON만 출력한다.
 *
 * 사용법:
 *   npx tsx scripts/parse-card-benefits.ts --text "편의점 10% 할인 (월 1만원 한도, 전월 실적 30만원 이상)"
 *   npx tsx scripts/parse-card-benefits.ts --file ./benefit.txt --provider auto
 *   npx tsx scripts/parse-card-benefits.ts --file ./benefit.txt --dry-run
 *   cat ./benefit.txt | npx tsx scripts/parse-card-benefits.ts --provider template
 */
import "dotenv/config";

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import type { AiExecutionSource } from "../src/lib/ai/cache";
import {
  CARD_BENEFIT_DRAFT_NOTICE,
  parseCardBenefitsFromText,
  type CardBenefitDraft,
} from "../src/lib/ai/card-benefit-parser";
import type { GeminiGenerateFn } from "../src/lib/ai/gemini-client";
import type { AiProviderMode } from "../src/lib/ai/provider";
import {
  assertSanitizedPayload,
  estimatePromptTokens,
  type SanitizeGuardContext,
} from "../src/lib/ai/sanitize";

const ALLOWED_PROVIDERS = new Set<AiProviderMode>(["auto", "gemini", "ollama", "template"]);

export type ParsedCardBenefitCliArgs = {
  filePath?: string;
  inlineText?: string;
  outPath?: string;
  provider?: AiProviderMode;
  dryRun: boolean;
};

export function parseCardBenefitCliArgs(args: string[]): ParsedCardBenefitCliArgs {
  const dryRun = args.includes("--dry-run");

  let filePath: string | undefined;
  const fileIdx = args.indexOf("--file");
  if (fileIdx >= 0 && args[fileIdx + 1]) {
    filePath = args[fileIdx + 1];
  }

  let inlineText: string | undefined;
  const textIdx = args.indexOf("--text");
  if (textIdx >= 0 && args[textIdx + 1]) {
    inlineText = args[textIdx + 1];
  }

  let outPath: string | undefined;
  const outIdx = args.indexOf("--out");
  if (outIdx >= 0 && args[outIdx + 1]) {
    outPath = args[outIdx + 1];
  }

  let provider: AiProviderMode | undefined;
  const providerIdx = args.indexOf("--provider");
  if (providerIdx >= 0 && args[providerIdx + 1]) {
    const rawProvider = args[providerIdx + 1] as AiProviderMode;
    if (!ALLOWED_PROVIDERS.has(rawProvider)) {
      throw new Error(
        `지원하지 않는 --provider 값입니다: ${rawProvider} (허용: auto | gemini | ollama | template)`,
      );
    }
    provider = rawProvider;
  }

  return { filePath, inlineText, outPath, provider, dryRun };
}

export type RunParseCardBenefitsCliOptions = {
  rawText: string;
  provider?: AiProviderMode;
  dryRun?: boolean;
  outPath?: string;
  guardContext?: SanitizeGuardContext;
  geminiApiKey?: string;
  geminiModels?: string[];
  geminiGenerateImpl?: GeminiGenerateFn;
  ollamaFetchImpl?: typeof fetch;
};

export type RunParseCardBenefitsCliResult = {
  dryRun: boolean;
  outPath: string | null;
  source: AiExecutionSource | null;
  model: string | null;
  attemptedModels: string[];
  benefits: CardBenefitDraft[];
  outputPayload: Record<string, unknown>;
};

export async function runParseCardBenefitsCli(
  options: RunParseCardBenefitsCliOptions,
): Promise<RunParseCardBenefitsCliResult> {
  const normalized = options.rawText.trim();
  if (!normalized) {
    throw new Error("분석할 카드 혜택 텍스트가 비어 있습니다. --text, --file 또는 stdin으로 입력하세요.");
  }

  if (options.dryRun) {
    assertSanitizedPayload({ raw_text: normalized }, options.guardContext);
    const outputPayload: Record<string, unknown> = {
      dry_run: true,
      sanitize_guard: "PASSED",
      input_chars: normalized.length,
      estimated_tokens: estimatePromptTokens({ raw_text: normalized }),
      review_notice: CARD_BENEFIT_DRAFT_NOTICE,
    };
    return {
      dryRun: true,
      outPath: null,
      source: null,
      model: null,
      attemptedModels: [],
      benefits: [],
      outputPayload,
    };
  }

  const parsed = await parseCardBenefitsFromText(normalized, {
    provider: options.provider,
    guardContext: options.guardContext,
    geminiApiKey: options.geminiApiKey,
    geminiModels: options.geminiModels,
    geminiGenerateImpl: options.geminiGenerateImpl,
    ollamaFetchImpl: options.ollamaFetchImpl,
  });

  const outputPayload: Record<string, unknown> = {
    source: parsed.source,
    model: parsed.model,
    attempted_models: parsed.attempted_models,
    count: parsed.benefits.length,
    review_notice: parsed.review_notice,
    benefits: parsed.benefits,
  };

  let savedPath: string | null = null;
  if (options.outPath) {
    const resolvedOut = path.resolve(options.outPath);
    mkdirSync(path.dirname(resolvedOut), { recursive: true });
    writeFileSync(resolvedOut, JSON.stringify(outputPayload, null, 2), "utf8");
    savedPath = resolvedOut;
  }

  return {
    dryRun: false,
    outPath: savedPath,
    source: parsed.source,
    model: parsed.model,
    attemptedModels: parsed.attempted_models,
    benefits: parsed.benefits,
    outputPayload,
  };
}

function readTextInput(parsed: ParsedCardBenefitCliArgs): string {
  if (parsed.inlineText) {
    return parsed.inlineText;
  }
  if (parsed.filePath) {
    return readFileSync(path.resolve(parsed.filePath), "utf8");
  }
  if (!process.stdin.isTTY) {
    return readFileSync(0, "utf8");
  }
  throw new Error("입력이 없습니다. --text, --file 또는 표준 입력(stdin)으로 혜택 텍스트를 전달하세요.");
}

async function main(): Promise<void> {
  const parsed = parseCardBenefitCliArgs(process.argv.slice(2));
  const rawText = readTextInput(parsed);
  const result = await runParseCardBenefitsCli({
    rawText,
    provider: parsed.provider,
    dryRun: parsed.dryRun,
    outPath: parsed.outPath,
  });

  if (result.outPath) {
    console.log(
      `CARD_BENEFITS_OK out=${result.outPath} count=${result.benefits.length} ` +
        `source=${result.source} model=${result.model}`,
    );
    return;
  }

  console.log(JSON.stringify(result.outputPayload, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(
      `[CARD_BENEFIT_PARSE_ERROR] ${error instanceof Error ? error.message : "카드 혜택 초안 파싱에 실패했습니다."}`,
    );
    process.exit(1);
  });
}
