import Decimal from "decimal.js";
import { describe, expect, it, vi } from "vitest";

import {
  assertLoopbackUrl,
  buildNarrationUserPrompt,
  buildTemplateNarration,
  narrateRuleSummary,
  selectEuroParticle,
  type NarrationRuleSummary,
} from "@/lib/services/ledger-narration";
import { ServiceError } from "@/lib/service-error";

function buildSummary(overrides?: Partial<NarrationRuleSummary>): NarrationRuleSummary {
  return {
    year: 2027,
    month: 1,
    is_deficit: true,
    deficit: "200000",
    surplus: "-200000",
    budget_overruns: [
      {
        category_key: "식비",
        budget: "100000",
        spent: "200000",
        overrun: "100000",
        usage_rate_percent: "200",
      },
    ],
    top_increases: [
      {
        category_key: "식비",
        current: "200000",
        avg_3m: "30000",
        delta: "170000",
        change_rate_percent: "566.67",
        is_new: false,
      },
    ],
    fixed_ratio_percent: "25",
    subscription_monthly_total: "11000",
    subscription_names: ["테스트구독"],
    emergency_allocated: "0",
    debts_allocated: "0",
    card_balance_total: "0",
    card_balance_count: 0,
    pension_allocated: "0",
    isa_allocated: "0",
    ...overrides,
  };
}

describe("assertLoopbackUrl", () => {
  it("allows loopback hosts only", () => {
    expect(assertLoopbackUrl("http://127.0.0.1:11434/api/chat").hostname).toBe("127.0.0.1");
    expect(assertLoopbackUrl("http://localhost:11434/api/chat").hostname).toBe("localhost");
  });

  it("rejects remote hosts and non-http schemes", () => {
    for (const url of [
      "https://example.com/api/chat",
      "http://example.com/api/chat",
      "http://192.168.0.10:11434/api/chat",
      "http://10.0.0.5/api/chat",
      "ftp://localhost/api/chat",
      "not-a-url",
    ]) {
      expect(() => assertLoopbackUrl(url)).toThrow(ServiceError);
    }
  });
});

describe("toNarrationRuleSummary", () => {
  it("exposes aggregate-only keys (no raw transaction rows)", () => {
    const summary = buildSummary();
    const keys = Object.keys(summary).sort();
    expect(keys).toEqual(
      [
        "year",
        "month",
        "is_deficit",
        "deficit",
        "surplus",
        "budget_overruns",
        "top_increases",
        "fixed_ratio_percent",
        "subscription_monthly_total",
        "subscription_names",
        "emergency_allocated",
        "debts_allocated",
        "card_balance_total",
        "card_balance_count",
        "pension_allocated",
        "isa_allocated",
      ].sort(),
    );
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain("merchant");
    expect(serialized).not.toContain("account_id");
  });
});

describe("selectEuroParticle", () => {
  it("selects '로' for vowel endings and 'ㄹ' batchim, '으로' for other consonants", () => {
    expect(selectEuroParticle("아이클라우드")).toBe("로");
    expect(selectEuroParticle("넷플릭스")).toBe("로");
    expect(selectEuroParticle("구글")).toBe("로");
    expect(selectEuroParticle("테스트구독")).toBe("으로");
    expect(selectEuroParticle("멜론")).toBe("으로");
  });

  it("handles digit endings by Korean reading", () => {
    expect(selectEuroParticle("요금제1")).toBe("로");
    expect(selectEuroParticle("요금제2")).toBe("로");
    expect(selectEuroParticle("요금제7")).toBe("로");
    expect(selectEuroParticle("요금제0")).toBe("으로");
    expect(selectEuroParticle("요금제3")).toBe("으로");
    expect(selectEuroParticle("요금제6")).toBe("으로");
  });
});

describe("buildTemplateNarration", () => {
  it("covers deficit, overrun, increase, fixed ratio and subscriptions with commas and particle", () => {
    const text = buildTemplateNarration(buildSummary());
    expect(text).toContain("200,000원 적자");
    expect(text).toContain("식비");
    expect(text).toContain("100,000원 초과");
    expect(text).toContain("170,000원 증가");
    expect(text).toContain("고정비 비중은 25%");
    expect(text).toContain("테스트구독으로 월 합계 11,000원입니다.");
  });

  it("uses '로' when the last subscription name ends without batchim", () => {
    const text = buildTemplateNarration(
      buildSummary({
        subscription_names: ["쿠팡와우", "아이클라우드"],
        subscription_monthly_total: "28990",
      }),
    );
    expect(text).toContain("쿠팡와우·아이클라우드로 월 합계 28,990원입니다.");
  });

  it("한 줄로 CARD_BALANCE 집계를 포함하고 카드대금이 없으면 생략한다", () => {
    const withCards = buildTemplateNarration(
      buildSummary({ card_balance_count: 2, card_balance_total: "2583522" }),
    );
    expect(withCards).toContain(
      "일반 카드대금 2건 2,583,522원은 다음 결제일에 납부 예정이라 고금리 상환 대상에서 제외됩니다.",
    );
    expect(withCards.match(/일반 카드대금/g)).toHaveLength(1);

    const withoutCards = buildTemplateNarration(buildSummary());
    expect(withoutCards).not.toContain("일반 카드대금");
  });

  it("states balanced months without overruns", () => {
    const text = buildTemplateNarration(
      buildSummary({
        is_deficit: false,
        deficit: "0",
        budget_overruns: [],
        top_increases: [],
        fixed_ratio_percent: null,
        subscription_names: [],
      }),
    );
    expect(text).toContain("적자가 아닙니다");
    expect(text).toContain("초과한 항목이 없습니다");
  });
});

describe("narrateRuleSummary", () => {
  it("calls loopback chat with constrained options and caps length", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(
        JSON.stringify({ message: { role: "assistant", content: `x`.repeat(2000) } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const result = await narrateRuleSummary(buildSummary(), {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "http://127.0.0.1:11434",
      model: "test-model",
    });

    expect(result.source).toBe("llm");
    expect(result.text.length).toBeLessThanOrEqual(800);
    expect(calls).toHaveLength(1);
    expect(new URL(calls[0].url).hostname).toBe("127.0.0.1");
    expect(calls[0].url.endsWith("/api/chat")).toBe(true);
    const body = JSON.parse(calls[0].init.body as string) as {
      model: string;
      stream: boolean;
      options: { temperature: number };
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.model).toBe("test-model");
    expect(body.stream).toBe(false);
    expect(body.options.temperature).toBe(0);
    expect(body.messages[0].role).toBe("system");
    expect(body.messages[1].role).toBe("user");
    // 요청 본문에는 집계 요약만 들어가고 원거래 식별자는 없다.
    expect(JSON.stringify(body)).not.toContain("merchant");
    expect(JSON.stringify(body)).not.toContain("account_id");
  });

  it("falls back to template when the server is unreachable", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("connect refused");
    });
    const result = await narrateRuleSummary(buildSummary(), {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.source).toBe("template");
    expect(result.text).toContain("200,000원 적자");
  });

  it("falls back to template without calling fetch for remote base urls", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const result = await narrateRuleSummary(buildSummary(), {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      baseUrl: "https://example.com",
    });
    expect(result.source).toBe("template");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("falls back to template on empty or error responses", async () => {
    const emptyImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: { content: "  " } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    const emptyResult = await narrateRuleSummary(buildSummary(), {
      fetchImpl: emptyImpl as unknown as typeof fetch,
    });
    expect(emptyResult.source).toBe("template");

    const errorImpl = vi.fn(async () => new Response("boom", { status: 500 }));
    const errorResult = await narrateRuleSummary(buildSummary(), {
      fetchImpl: errorImpl as unknown as typeof fetch,
    });
    expect(errorResult.source).toBe("template");
  });
});

describe("buildNarrationUserPrompt", () => {
  it("embeds only the rule summary", () => {
    const summary = buildSummary();
    const prompt = buildNarrationUserPrompt(summary);
    expect(prompt).toContain(JSON.stringify(summary));
    expect(Decimal.isDecimal(summary.deficit)).toBe(false);
  });
});

describe("narrateRuleSummary — Gemini 다단계 폴백 (Phase G4-1)", () => {
  it("strips subscription_names before calling Gemini and falls back across models", async () => {
    const seenPrompts: string[] = [];
    const calledModels: string[] = [];

    const result = await narrateRuleSummary(buildSummary(), {
      provider: "gemini",
      geminiApiKey: "test-key",
      geminiModels: ["gemini-helium", "gemini-3.8-flash"],
      geminiGenerateImpl: async ({ model, userPrompt }) => {
        calledModels.push(model);
        seenPrompts.push(userPrompt);
        if (model === "gemini-helium") {
          throw Object.assign(new Error("429 RESOURCE_EXHAUSTED"), { status: 429 });
        }
        return "2027년 1월은 식비 예산 초과로 200,000원 적자입니다.";
      },
    });

    expect(result.source).toBe("gemini");
    expect(result.model).toBe("gemini-3.8-flash");
    expect(calledModels).toEqual(["gemini-helium", "gemini-3.8-flash"]);
    // G0-1 규칙: 개별 구독명(테스트구독)은 Gemini 프롬프트에 포함되지 않아야 한다.
    expect(seenPrompts[0]).not.toContain("테스트구독");
    expect(seenPrompts[0]).not.toContain("subscription_names");
    expect(seenPrompts[0]).toContain('"subscription_count":1');
  });

  it("short-circuits Gemini on 401 auth error and falls back to loopback Ollama", async () => {
    const geminiCalls: string[] = [];
    const ollamaUrls: string[] = [];

    const result = await narrateRuleSummary(buildSummary(), {
      provider: "auto",
      geminiApiKey: "bad-key",
      geminiModels: ["gemini-helium", "gemini-3.8-flash"],
      geminiGenerateImpl: async ({ model }) => {
        geminiCalls.push(model);
        throw Object.assign(new Error("401 API_KEY_INVALID"), { status: 401 });
      },
      fetchImpl: vi.fn(async (url: string | URL | Request) => {
        ollamaUrls.push(String(url));
        return new Response(
          JSON.stringify({ message: { content: "로컬 Ollama 폴백 문장입니다." } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }) as unknown as typeof fetch,
    });

    expect(geminiCalls).toEqual(["gemini-helium"]);
    expect(ollamaUrls).toHaveLength(1);
    expect(new URL(ollamaUrls[0]).hostname).toBe("127.0.0.1");
    expect(result.source).toBe("llm");
  });
});
