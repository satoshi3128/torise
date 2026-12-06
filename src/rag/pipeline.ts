/**
 * askManual(): UI と CLI から呼ぶ唯一の入り口。
 *   mode "standard": 検索 → LLM 生成を常に実行する（比較の基準）
 *   mode "jev"     : 前段ゲート → 検索 → 後段ゲート → LLM 生成。ゲートの判定で不要なステップを飛ばす
 *                    前段で対象の家電を特定できなければ、検索せずに聞き返す（clarify）。特定できればその家電に絞って検索する
 *   options.appliance: 利用者が聞き返しのボタンで選んだ家電。両モードとも、この家電に絞って検索する（比較を公平にするため）
 * ゲートが失敗（タイムアウトや API エラー）したときは通常 RAG と同じ動きにフォールバックし、debug.fallbacks に記録する。
 * ただし前段の失敗時も、危険症状のキーワードを含む質問は LLM に渡さず、決まった安全案内を返す。
 */
import { RAG_CONFIG } from "@/config";
import { createGate, detectSafetyEmergency, type DecisionGate, type PostGateResult, type PreGateResult } from "./gates";
import { generateAnswer, type GenerateResult } from "./generator";
import { searchManual, type SearchFilter, type SearchResult } from "./retriever";
import { CLARIFY_MESSAGE, isNotFoundAnswer, NOT_FOUND_MESSAGE, OUT_OF_SCOPE_MESSAGE, SAFETY_MESSAGE } from "./templates";
import type { ApplianceType, RetrievedChunk } from "./types";

export type AskMode = "standard" | "jev";
export type SkippedStep = "search" | "post_gate" | "llm";

/** 聞き返しで提示する家電（UI のボタンの順番） */
export const CLARIFY_OPTIONS: ApplianceType[] = ["air_conditioner", "microwave", "washing_machine"];

export type AskManualResponse = {
  answer: string;
  mode: AskMode;
  citations: Array<{ chunkId: string; applianceType: ApplianceType; model: string; sourceSection: string }>;
  /** 対象の家電を特定できず聞き返したとき（jev のみ）。options から選んで同じ質問を送り直す */
  clarify?: { options: ApplianceType[] };
  metrics: {
    jevPreMs: number | null;
    searchMs: number | null;
    jevPostMs: number | null;
    llmMs: number | null;
    totalMs: number;
    skippedSteps: SkippedStep[];
  };
  debug: {
    gate?: string;
    preGate?: PreGateResult;
    postGate?: PostGateResult;
    /** 検索を絞り込んだ家電（利用者の選択、または前段の判定） */
    appliance?: ApplianceType;
    retrievedCount: number;
    /** LLM に渡したチャンク数と入力トークン数（コスト比較用） */
    contextChunks: number;
    llmInputTokens: number | null;
    /** recovery: フォールバック中に別の手段で判定したとき（keyword_safety = キーワードで危険症状と判定） */
    fallbacks: Array<{ stage: "pre_gate" | "post_gate"; error: string; recovery?: "keyword_safety" }>;
  };
};

export type PipelineDeps = {
  gate: DecisionGate;
  search: (question: string, topK: number, filter?: SearchFilter) => Promise<SearchResult>;
  generate: (question: string, chunks: RetrievedChunk[]) => Promise<GenerateResult>;
};

let defaultDeps: PipelineDeps | undefined;
function getDefaultDeps(): PipelineDeps {
  defaultDeps ??= { gate: createGate(), search: searchManual, generate: generateAnswer };
  return defaultDeps;
}

const toCitation = (c: RetrievedChunk) => ({
  chunkId: c.id,
  applianceType: c.applianceType,
  model: c.model,
  sourceSection: c.sourceSection,
});

function errorMessage(e: unknown): string {
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}

export async function askManual(
  question: string,
  options: { mode: AskMode; appliance?: ApplianceType },
  deps: Partial<PipelineDeps> = {},
): Promise<AskManualResponse> {
  // テストでは 3 つとも差し替える。足りない分だけ既定の実装（DB / Gemini / GATE_IMPL のゲート）を使う
  const d: PipelineDeps =
    deps.gate && deps.search && deps.generate ? (deps as PipelineDeps) : { ...getDefaultDeps(), ...deps };
  const started = performance.now();
  const total = () => Math.round(performance.now() - started);

  const metrics: AskManualResponse["metrics"] = {
    jevPreMs: null,
    searchMs: null,
    jevPostMs: null,
    llmMs: null,
    totalMs: 0,
    skippedSteps: [],
  };
  const debug: AskManualResponse["debug"] = {
    retrievedCount: 0,
    contextChunks: 0,
    llmInputTokens: null,
    fallbacks: [],
  };
  const useGate = options.mode === "jev";
  if (useGate) debug.gate = d.gate.name;

  const finish = (
    answer: string,
    citations: AskManualResponse["citations"],
    extra: Pick<AskManualResponse, "clarify"> = {},
  ): AskManualResponse => {
    metrics.totalMs = total();
    return { answer, mode: options.mode, citations, ...extra, metrics, debug };
  };

  // 1. 前段ゲート
  if (useGate) {
    const t = performance.now();
    try {
      const pre = await d.gate.evaluatePreGate(question);
      debug.preGate = pre;
      metrics.jevPreMs = pre.latencyMs;
      if (pre.decision !== "in_scope") {
        metrics.skippedSteps = ["search", "post_gate", "llm"];
        return finish(pre.decision === "safety_emergency" ? SAFETY_MESSAGE : OUT_OF_SCOPE_MESSAGE, []);
      }
    } catch (e) {
      const elapsed = Math.round(performance.now() - t);
      metrics.jevPreMs = elapsed;
      // 危険症状を LLM の生成に任せない。ゲートが落ちていてもキーワードで拾えるものは安全案内で返す
      const safety = detectSafetyEmergency(question);
      if (safety.hit) {
        debug.fallbacks.push({ stage: "pre_gate", error: errorMessage(e), recovery: "keyword_safety" });
        console.warn(`[askManual] pre_gate failed, keyword safety hit (${safety.labels.join(",")}), returning safety message: ${errorMessage(e)}`);
        debug.preGate = {
          decision: "safety_emergency",
          confidence: 0.95,
          reason: `前段ゲートが失敗したため、キーワードによる安全判定を使用（${safety.labels.join("・")}）`,
          latencyMs: elapsed,
        };
        metrics.skippedSteps = ["search", "post_gate", "llm"];
        return finish(SAFETY_MESSAGE, []);
      }
      debug.fallbacks.push({ stage: "pre_gate", error: errorMessage(e) });
      console.warn(`[askManual] pre_gate failed, no safety keyword, falling back to in_scope: ${errorMessage(e)}`);
    }
  }

  // 1.5 対象の家電（利用者の選択 > 前段の判定）。前段が「特定できない」と判定したら聞き返す。
  //     前段が失敗したとき・家電を判定しないゲートのときは、聞き返さずに絞らず検索する
  let appliance = options.appliance;
  const detected = useGate ? debug.preGate?.appliance : undefined;
  if (!appliance && detected) {
    if (detected.value === "unspecified") {
      metrics.skippedSteps = ["search", "post_gate", "llm"];
      return finish(CLARIFY_MESSAGE, [], { clarify: { options: [...CLARIFY_OPTIONS] } });
    }
    appliance = detected.value;
  }
  debug.appliance = appliance;

  // 2. ベクトル検索
  const search = await d.search(question, RAG_CONFIG.topK, appliance ? { applianceType: appliance } : undefined);
  metrics.searchMs = search.searchMs;
  debug.retrievedCount = search.chunks.length;

  // 3. 後段ゲート
  let context = search.chunks;
  if (useGate) {
    const t = performance.now();
    try {
      const post = await d.gate.evaluatePostGate(question, search.chunks);
      debug.postGate = post;
      metrics.jevPostMs = post.latencyMs;
      if (!post.sufficient) {
        metrics.skippedSteps = ["llm"];
        return finish(NOT_FOUND_MESSAGE, []);
      }
      const selected = new Set(post.selectedChunkIds);
      context = search.chunks.filter((c) => selected.has(c.id));
    } catch (e) {
      metrics.jevPostMs = Math.round(performance.now() - t);
      context = search.chunks.slice(0, RAG_CONFIG.maxContextChunks);
      debug.fallbacks.push({ stage: "post_gate", error: errorMessage(e) });
      console.warn(`[askManual] post_gate failed, using top ${context.length} chunks: ${errorMessage(e)}`);
    }
  }

  // 4. 回答生成 + 出典
  const gen = await d.generate(question, context);
  metrics.llmMs = gen.llmMs;
  debug.contextChunks = context.length;
  debug.llmInputTokens = gen.inputTokens;
  const citations = isNotFoundAnswer(gen.answer) ? [] : context.map(toCitation);
  return finish(gen.answer, citations);
}
