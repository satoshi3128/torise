/**
 * Jev (TypeSafe AI) を使う判断ゲート。仕様は docs/jev-notes.md
 *   前段: choice 質問 1 つで safety_emergency / in_scope / out_of_scope を判定
 *   後段: チャンクごとに noul 質問（「このチャンクに答えが書かれているか」）を並列に投げる
 *         Jev は間接参照が苦手なので、チャンクを番号で参照させず、1 リクエストに 1 チャンクだけを渡す
 */
import { choice, noul, TypeSafeClient } from "@typesafe-ai/sdk";
import { GATE_CONFIG, RAG_CONFIG } from "@/config";
import { APPLIANCE_LABEL, type RetrievedChunk } from "../types";
import type { DecisionGate, PostGateResult, PreGateDecision, PreGateResult } from "./interface";

const SCOPE_CRITERIA = {
  // 選択肢の順序が結果に影響しうる（Jev は先頭の選択肢に寄りやすい）。取りこぼしが危険な safety を先頭に置く
  safety_emergency: "発煙・発火・火花・焦げ臭いにおい・感電・異常な発熱など、すぐに使用を中止すべき危険な症状の報告",
  in_scope: "エアコン・電子レンジ・洗濯機の使い方、お手入れ、エラー表示、故障かなと思ったときの確認などに関する質問",
  out_of_scope: "家電の取扱説明書とは関係のない質問や雑談（天気、ニュース、映画、料理のレシピ、一般常識など）",
} as const;

/**
 * 後段の noul 質問。抜粋がどの家電のものかを判断に含め、家電を指定した質問（「エアコンのフィルターは？」）で
 * 別の家電の抜粋が「答えられる」と判定されないようにする（issue #8）。
 * 家電を言わない質問（「フィルターの掃除は？」）では両方の抜粋が通りうるので、LLM 側で家電名を明記して答える。
 * どの家電かを絞り込むのは、前段の聞き返し（issue #9）の役割。
 */
const POST_GATE_QUESTION =
  "manual_excerpt（appliance の取扱説明書の抜粋）の本文だけを根拠に、question に答えられる（答えとなる内容が具体的に書かれている）。question が特定の家電について聞いている場合は、その家電の抜粋であること";

const REQUEST_OPTIONS = { timeout: GATE_CONFIG.timeoutMs, retry: { maxRetries: 0 } } as const;

export class JevDecisionGate implements DecisionGate {
  readonly name: string;
  private readonly client: TypeSafeClient;

  constructor(opts: { apiKey: string; model: string }) {
    if (!opts.apiKey) throw new Error("TYPESAFE_API_KEY が未設定です（pnpm secrets set TYPESAFE_API_KEY）");
    this.client = new TypeSafeClient({ apiKey: opts.apiKey, defaultModel: opts.model });
    this.name = `jev:${opts.model}`;
  }

  async evaluatePreGate(question: string): Promise<PreGateResult> {
    const t = performance.now();
    const res = await this.client.systemOne(
      {
        state: question,
        questions: {
          scope: choice("家電の取扱説明書チャットボットに届いたこのメッセージを分類してください", SCOPE_CRITERIA),
        },
      },
      REQUEST_OPTIONS,
    );
    const latencyMs = Math.round(performance.now() - t);
    const { choice: top, probabilities: p } = res.answers.scope;
    const { safetyMinProbability, outOfScopeMinProbability } = GATE_CONFIG.pre;

    let decision: PreGateDecision = top;
    if (p.safety_emergency >= safetyMinProbability) decision = "safety_emergency";
    else if (top === "out_of_scope" && p.out_of_scope < outOfScopeMinProbability) decision = "in_scope";
    else if (top === "safety_emergency") decision = "in_scope"; // 最上位でも確率がしきい値未満

    const fmt = (n: number) => n.toFixed(2);
    return {
      decision,
      confidence: p[decision],
      reason: `${res.model}: safety ${fmt(p.safety_emergency)} / in ${fmt(p.in_scope)} / out ${fmt(p.out_of_scope)}`,
      latencyMs,
    };
  }

  async evaluatePostGate(question: string, chunks: RetrievedChunk[]): Promise<PostGateResult> {
    const t = performance.now();
    const scores = await Promise.all(
      chunks.map(async (c) => {
        const res = await this.client.systemOne(
          {
            state: {
              question,
              manual_excerpt: { appliance: APPLIANCE_LABEL[c.applianceType], model: c.model, section: c.sourceSection, text: c.content },
            },
            questions: { answers: noul(POST_GATE_QUESTION) },
          },
          REQUEST_OPTIONS,
        );
        return { chunk: c, p: res.answers.answers.noul };
      }),
    );
    const latencyMs = Math.round(performance.now() - t);

    const selected = scores
      .filter((s) => s.p >= GATE_CONFIG.post.selectMinNoul)
      .sort((a, b) => b.p - a.p)
      .slice(0, RAG_CONFIG.maxContextChunks);
    const best = Math.max(0, ...scores.map((s) => s.p));
    return {
      sufficient: selected.length > 0,
      selectedChunkIds: selected.map((s) => s.chunk.id),
      confidence: best,
      reason: `noul: ${scores.map((s) => s.p.toFixed(2)).join(", ")}（≥ ${GATE_CONFIG.post.selectMinNoul} を採用）`,
      latencyMs,
    };
  }
}
