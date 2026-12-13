import { describe, expect, it, vi } from "vitest";
import type { DecisionGate, PostGateResult, PreGateResult } from "./gates";
import { DbUnavailableError } from "@/db/availability";
import { askManual, type PipelineDeps } from "./pipeline";
import { CLARIFY_MESSAGE, NOT_FOUND_MESSAGE, OUT_OF_SCOPE_MESSAGE, SAFETY_MESSAGE } from "./templates";
import type { RetrievedChunk } from "./types";

const chunks: RetrievedChunk[] = ["c1", "c2", "c3", "c4", "c5"].map((id, i) => ({
  id,
  applianceType: "air_conditioner",
  model: "SAMPLE-AC-2026",
  category: "maintenance",
  sourceSection: `セクション${i + 1}（P.${i + 1}）`,
  content: `本文${i + 1}`,
  similarity: 0.8 - i * 0.02,
}));

function makeDeps(opts: {
  pre?: Partial<PreGateResult> | Error;
  post?: Partial<PostGateResult> | Error;
  answer?: string;
}) {
  const gate: DecisionGate = {
    name: "fake",
    evaluatePreGate: vi.fn(async () => {
      if (opts.pre instanceof Error) throw opts.pre;
      return { decision: "in_scope", confidence: 0.9, reason: "", latencyMs: 5, ...opts.pre } as PreGateResult;
    }),
    evaluatePostGate: vi.fn(async () => {
      if (opts.post instanceof Error) throw opts.post;
      return { sufficient: true, selectedChunkIds: ["c2", "c1"], confidence: 0.9, reason: "", latencyMs: 7, ...opts.post } as PostGateResult;
    }),
  };
  const deps = {
    gate,
    search: vi.fn(async () => ({ chunks, searchMs: 50, embedMs: 40, dbMs: 10 })),
    generate: vi.fn(async (_q: string, ctx: RetrievedChunk[]) => ({
      answer: opts.answer ?? `回答（${ctx.length}件）`,
      llmMs: 300,
      inputTokens: 100 * ctx.length,
      outputTokens: 20,
    })),
  } satisfies PipelineDeps;
  return deps;
}

describe("askManual (standard)", () => {
  it("ゲートを使わず、検索した全チャンクで生成する", async () => {
    const deps = makeDeps({});
    const r = await askManual("質問", { mode: "standard" }, deps);
    expect(deps.gate.evaluatePreGate).not.toHaveBeenCalled();
    expect(deps.generate).toHaveBeenCalledWith("質問", chunks);
    expect(r.metrics).toMatchObject({ jevPreMs: null, jevPostMs: null, searchMs: 50, llmMs: 300, skippedSteps: [] });
    expect(r.citations).toHaveLength(5);
  });

  it("機種を特定できない質問でも聞き返さない（前段ゲートを使わない）", async () => {
    const deps = makeDeps({ pre: { appliance: { value: "unspecified", confidence: 0.9 } } });
    const r = await askManual("フィルターの掃除は？", { mode: "standard" }, deps);
    expect(r.clarify).toBeUndefined();
    expect(deps.search).toHaveBeenCalledWith("フィルターの掃除は？", 5, undefined);
    expect(deps.generate).toHaveBeenCalled();
  });

  it("利用者が選んだ家電があれば、その家電に絞って検索する（比較を公平にするため）", async () => {
    const deps = makeDeps({});
    const r = await askManual("フィルターの掃除は？", { mode: "standard", appliance: "washing_machine" }, deps);
    expect(deps.search).toHaveBeenCalledWith("フィルターの掃除は？", 5, { applianceType: "washing_machine" });
    expect(r.debug.appliance).toBe("washing_machine");
  });
});

describe("askManual (jev / 機種の特定)", () => {
  it("対象内だが機種を特定できない: 検索せずに聞き返す", async () => {
    const deps = makeDeps({ pre: { appliance: { value: "unspecified", confidence: 0.7 } } });
    const r = await askManual("フィルターの掃除は？", { mode: "jev" }, deps);
    expect(r.answer).toBe(CLARIFY_MESSAGE);
    expect(r.clarify).toEqual({ options: ["air_conditioner", "microwave", "washing_machine"] });
    expect(r.citations).toEqual([]);
    expect(r.metrics.skippedSteps).toEqual(["search", "post_gate", "llm"]);
    expect(r.metrics.searchMs).toBeNull();
    expect(deps.search).not.toHaveBeenCalled();
    expect(deps.generate).not.toHaveBeenCalled();
  });

  it("機種を特定できた: その家電に絞って検索する", async () => {
    const deps = makeDeps({ pre: { appliance: { value: "air_conditioner", confidence: 0.9 } } });
    const r = await askManual("冷房が効かない", { mode: "jev" }, deps);
    expect(r.clarify).toBeUndefined();
    expect(deps.search).toHaveBeenCalledWith("冷房が効かない", 5, { applianceType: "air_conditioner" });
    expect(r.debug.appliance).toBe("air_conditioner");
  });

  it("利用者が選んだ家電は、前段の「特定できない」より優先する", async () => {
    const deps = makeDeps({ pre: { appliance: { value: "unspecified", confidence: 0.7 } } });
    const r = await askManual("フィルターの掃除は？", { mode: "jev", appliance: "washing_machine" }, deps);
    expect(r.clarify).toBeUndefined();
    expect(deps.search).toHaveBeenCalledWith("フィルターの掃除は？", 5, { applianceType: "washing_machine" });
    expect(deps.generate).toHaveBeenCalled();
  });

  it("安全緊急は機種を特定できなくても聞き返さず、安全案内を返す", async () => {
    const deps = makeDeps({ pre: { decision: "safety_emergency", appliance: { value: "unspecified", confidence: 0.9 } } });
    const r = await askManual("煙が出た", { mode: "jev" }, deps);
    expect(r.answer).toBe(SAFETY_MESSAGE);
    expect(r.clarify).toBeUndefined();
  });

  it("前段ゲートが失敗したら聞き返さず、絞らずに検索する", async () => {
    const deps = makeDeps({ pre: new Error("timeout") });
    const r = await askManual("フィルターの掃除は？", { mode: "jev" }, deps);
    expect(r.clarify).toBeUndefined();
    expect(deps.search).toHaveBeenCalledWith("フィルターの掃除は？", 5, undefined);
  });

  it("家電を判定しないゲートでは聞き返さない", async () => {
    const deps = makeDeps({});
    const r = await askManual("質問", { mode: "jev" }, deps);
    expect(r.clarify).toBeUndefined();
    expect(r.debug.appliance).toBeUndefined();
  });
});

describe("askManual (jev)", () => {
  it("in_scope + 根拠あり: 選ばれたチャンクだけを LLM に渡し、出典を返す", async () => {
    const deps = makeDeps({});
    const r = await askManual("質問", { mode: "jev" }, deps);
    expect(deps.generate).toHaveBeenCalledWith("質問", [chunks[0], chunks[1]]);
    expect(r.citations.map((c) => c.chunkId)).toEqual(["c1", "c2"]);
    expect(r.metrics).toMatchObject({ jevPreMs: 5, searchMs: 50, jevPostMs: 7, llmMs: 300, skippedSteps: [] });
    expect(r.debug.contextChunks).toBe(2);
  });

  it("safety_emergency: 検索・後段・LLM をスキップして安全案内を返す", async () => {
    const deps = makeDeps({ pre: { decision: "safety_emergency" } });
    const r = await askManual("煙が出た", { mode: "jev" }, deps);
    expect(r.answer).toBe(SAFETY_MESSAGE);
    expect(r.metrics.skippedSteps).toEqual(["search", "post_gate", "llm"]);
    expect(deps.search).not.toHaveBeenCalled();
    expect(deps.generate).not.toHaveBeenCalled();
  });

  it("out_of_scope: 対象外の案内を返す", async () => {
    const deps = makeDeps({ pre: { decision: "out_of_scope" } });
    const r = await askManual("天気", { mode: "jev" }, deps);
    expect(r.answer).toBe(OUT_OF_SCOPE_MESSAGE);
    expect(r.metrics.searchMs).toBeNull();
  });

  it("out_of_scope なら、家電が特定できなくても聞き返さない", async () => {
    const deps = makeDeps({ pre: { decision: "out_of_scope", appliance: { value: "unspecified", confidence: 0.1 } } });
    const r = await askManual("天気", { mode: "jev" }, deps);
    expect(r.answer).toBe(OUT_OF_SCOPE_MESSAGE);
    expect(r.clarify).toBeUndefined();
  });

  it("根拠なし: LLM をスキップして「記載なし」と返す", async () => {
    const deps = makeDeps({ post: { sufficient: false, selectedChunkIds: [] } });
    const r = await askManual("スニーカー", { mode: "jev" }, deps);
    expect(r.answer).toBe(NOT_FOUND_MESSAGE);
    expect(r.metrics.skippedSteps).toEqual(["llm"]);
    expect(r.citations).toEqual([]);
    expect(deps.generate).not.toHaveBeenCalled();
  });

  it("前段ゲートが失敗したら in_scope として続行し、フォールバックを記録する", async () => {
    const deps = makeDeps({ pre: new Error("timeout") });
    const r = await askManual("質問", { mode: "jev" }, deps);
    expect(r.debug.fallbacks).toEqual([{ stage: "pre_gate", error: "Error: timeout" }]);
    expect(r.debug.preGate).toBeUndefined();
    expect(deps.search).toHaveBeenCalled();
    expect(deps.generate).toHaveBeenCalled();
  });

  it("前段も後段ゲートも失敗したら、両方を記録して上位チャンクで生成する（安全判定には当たらない質問）", async () => {
    const deps = makeDeps({ pre: new Error("timeout"), post: new Error("529") });
    const r = await askManual("フィルターの掃除方法は？", { mode: "jev" }, deps);
    expect(r.debug.fallbacks.map((f) => [f.stage, f.recovery])).toEqual([
      ["pre_gate", undefined],
      ["post_gate", undefined],
    ]);
    expect(deps.generate).toHaveBeenCalled();
    expect(r.debug.contextChunks).toBe(3);
  });

  it("前段ゲートが失敗しても、危険症状のキーワードがあれば LLM を呼ばずに安全案内を返す", async () => {
    const deps = makeDeps({ pre: new Error("timeout") });
    const r = await askManual("電子レンジから火花が出ました", { mode: "jev" }, deps);
    expect(r.answer).toBe(SAFETY_MESSAGE);
    expect(r.citations).toEqual([]);
    expect(r.metrics.skippedSteps).toEqual(["search", "post_gate", "llm"]);
    expect(deps.search).not.toHaveBeenCalled();
    expect(deps.generate).not.toHaveBeenCalled();
    expect(r.debug.fallbacks).toEqual([{ stage: "pre_gate", error: "Error: timeout", recovery: "keyword_safety" }]);
    expect(r.debug.preGate?.decision).toBe("safety_emergency");
    expect(r.debug.preGate?.reason).toContain("火花");
  });

  it("後段ゲートが失敗したら上位チャンクで生成し、フォールバックを記録する", async () => {
    const deps = makeDeps({ post: new Error("529") });
    const r = await askManual("質問", { mode: "jev" }, deps);
    expect(r.debug.fallbacks[0]?.stage).toBe("post_gate");
    expect(r.debug.contextChunks).toBe(3);
  });

  it("一部の家電にだけ「記載なし」と書いた回答では、出典を残す", async () => {
    const deps = makeDeps({ answer: `エアコン：2 週間に 1 回です。洗濯機：${NOT_FOUND_MESSAGE}` });
    const r = await askManual("質問", { mode: "jev" }, deps);
    expect(r.citations.length).toBeGreaterThan(0);
  });

  it("LLM が「記載なし」と答えたら出典は付けない", async () => {
    const deps = makeDeps({ answer: NOT_FOUND_MESSAGE });
    const r = await askManual("質問", { mode: "jev" }, deps);
    expect(r.citations).toEqual([]);
  });
});

describe("askManual (DB が使えないとき)", () => {
  const dbDown = () => {
    const deps = makeDeps({});
    deps.search.mockRejectedValue(new DbUnavailableError("ongoing"));
    return deps;
  };

  it("通常 RAG は検索で DbUnavailableError をそのまま投げる（route が表示を出し分ける）", async () => {
    await expect(askManual("質問", { mode: "standard" }, dbDown())).rejects.toBeInstanceOf(DbUnavailableError);
  });

  it.each([
    ["対象外", { decision: "out_of_scope" } as const, OUT_OF_SCOPE_MESSAGE],
    ["安全緊急", { decision: "safety_emergency" } as const, SAFETY_MESSAGE],
    ["聞き返し", { appliance: { value: "unspecified", confidence: 0.9 } } as const, CLARIFY_MESSAGE],
  ])("Jev 強化 RAG は、DB を使わない判定（%s）なら答えられる", async (_label, pre, message) => {
    const deps = dbDown();
    deps.gate.evaluatePreGate = vi.fn(async () => ({ decision: "in_scope", confidence: 0.9, reason: "", latencyMs: 5, ...pre }) as PreGateResult);
    const r = await askManual("質問", { mode: "jev" }, deps);
    expect(r.answer).toBe(message);
    expect(deps.search).not.toHaveBeenCalled();
  });
});
