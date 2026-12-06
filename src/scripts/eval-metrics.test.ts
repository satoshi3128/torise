import { describe, expect, it } from "vitest";
import type { AskManualResponse } from "@/rag/pipeline";
import { NOT_FOUND_MESSAGE } from "@/rag/templates";
import { citedAppliances, isGateLlmMismatch } from "./eval-metrics";

type Citation = AskManualResponse["citations"][number];

function res(opts: { answer?: string; sufficient?: boolean; citations?: Citation[] }): AskManualResponse {
  return {
    answer: opts.answer ?? "回答",
    mode: "jev",
    citations: opts.citations ?? [],
    metrics: { jevPreMs: 1, searchMs: 1, jevPostMs: 1, llmMs: 1, totalMs: 4, skippedSteps: [] },
    debug: {
      postGate:
        opts.sufficient === undefined
          ? undefined
          : { sufficient: opts.sufficient, selectedChunkIds: [], confidence: 0.9, reason: "", latencyMs: 1 },
      retrievedCount: 5,
      contextChunks: 1,
      llmInputTokens: 100,
      fallbacks: [],
    },
  };
}

const cite = (applianceType: Citation["applianceType"], chunkId: string): Citation => ({
  chunkId,
  applianceType,
  model: "SAMPLE-XX-2026",
  sourceSection: "セクション",
});

describe("isGateLlmMismatch", () => {
  it("後段ゲートが根拠ありと判定し、LLM が記載なしと答えたら不一致", () => {
    expect(isGateLlmMismatch(res({ sufficient: true, answer: NOT_FOUND_MESSAGE }))).toBe(true);
  });

  it("一部の家電にだけ記載なしと書いた回答は、不一致に数えない", () => {
    const answer = `エアコン：2 週間に 1 回が目安です。
洗濯機：${NOT_FOUND_MESSAGE}`;
    expect(isGateLlmMismatch(res({ sufficient: true, answer }))).toBe(false);
  });

  it("後段ゲートが根拠ありで、LLM が回答したら一致", () => {
    expect(isGateLlmMismatch(res({ sufficient: true, answer: "1. フィルターを外す" }))).toBe(false);
  });

  it("後段ゲートが根拠なし、または後段ゲートを通っていない回は数えない", () => {
    expect(isGateLlmMismatch(res({ sufficient: false, answer: NOT_FOUND_MESSAGE }))).toBe(false);
    expect(isGateLlmMismatch(res({ answer: NOT_FOUND_MESSAGE }))).toBe(false);
  });
});

describe("citedAppliances", () => {
  it("引用の家電名を出てきた順に重複なしで返す", () => {
    const r = res({ citations: [cite("air_conditioner", "a"), cite("washing_machine", "b"), cite("air_conditioner", "c")] });
    expect(citedAppliances(r)).toEqual(["エアコン", "洗濯機"]);
  });

  it("引用が無ければ空配列", () => {
    expect(citedAppliances(res({}))).toEqual([]);
  });
});
