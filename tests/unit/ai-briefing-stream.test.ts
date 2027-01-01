import { afterEach, expect, it, vi } from "vitest";
import { api } from "@/lib/api/client";

afterEach(() => vi.unstubAllGlobals());

it("스트림의 모델 시도 번호를 전달하고 폴백 시 번호를 지운다", async () => {
  const events = [
    { stage: "gemini", attempt: { current: 1, total: 2 } },
    { stage: "gemini", attempt: { current: 2, total: 2 } },
    { stage: "ollama" },
    { result: { source: "template" } },
  ];
  vi.stubGlobal("fetch", vi.fn(async () => new Response(events.map((event) => JSON.stringify(event)).join("\n") + "\n")));
  const progress = vi.fn();
  const result = await api.generateAiBriefing({ type: "weekly" }, progress);
  expect(progress.mock.calls).toEqual([
    ["gemini", { current: 1, total: 2 }],
    ["gemini", { current: 2, total: 2 }],
    ["ollama", undefined],
  ]);
  expect(result.source).toBe("template");
});
