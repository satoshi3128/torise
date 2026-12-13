/**
 * Jev (TypeSafe AI) を使う判断ゲート。仕様は docs/jev-notes.md
 *   前段: 1 リクエストに choice 質問を 2 つ入れて、safety_emergency / in_scope / out_of_scope と、対象の家電を判定
 *   後段: チャンクごとに noul 質問（「このチャンクに答えが書かれているか」）を並列に投げる
 *         Jev は間接参照が苦手なので、チャンクを番号で参照させず、1 リクエストに 1 チャンクだけを渡す
 */
import { choice, noul, TypeSafeClient } from "@typesafe-ai/sdk";
import { GATE_CONFIG, RAG_CONFIG } from "@/config";
import { jevAlert, type JevAlert } from "@/lib/jev-alert";
import { APPLIANCE_LABEL, type ApplianceType, type RetrievedChunk } from "../types";
import type { DecisionGate, PostGateResult, PreGateDecision, PreGateResult } from "./interface";
import { detectApplianceByNameOrCode } from "./mock";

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

// 対象の家電。どれか 1 つに決められない質問（「フィルターの掃除は？」など）は unspecified にして、パイプラインが聞き返す
const APPLIANCE_CRITERIA = {
  air_conditioner: "エアコン（冷房・暖房・除湿、室内機・室外機、リモコン、エアフィルター）",
  microwave: "電子レンジ（あたため・解凍、庫内、容器）",
  washing_machine: "洗濯機（洗濯・脱水、洗濯槽、糸くずフィルター、洗剤）",
  unspecified: "どの家電についての質問か特定できない、または複数の家電に当てはまる",
} as const;

const REQUEST_OPTIONS = { timeout: GATE_CONFIG.timeoutMs, retry: { maxRetries: 0 } } as const;

export class JevDecisionGate implements DecisionGate {
  readonly name: string;
  private readonly client: TypeSafeClient;
  private readonly alert: JevAlert;

  /** client と alert はテスト用の差し替え口（通常は渡さない） */
  constructor(opts: { apiKey: string; model: string; client?: TypeSafeClient; alert?: JevAlert }) {
    if (!opts.client && !opts.apiKey) throw new Error("TYPESAFE_API_KEY が未設定です（pnpm secrets set TYPESAFE_API_KEY）");
    this.client = opts.client ?? new TypeSafeClient({ apiKey: opts.apiKey, defaultModel: opts.model });
    this.alert = opts.alert ?? jevAlert;
    this.name = `jev:${opts.model}`;
  }

  /** 成功・失敗を記録する（失敗が続いたら Discord に通知し、残高と API キーの確認を促す）。エラーはそのまま投げる */
  private async track<T>(call: Promise<T>): Promise<T> {
    try {
      const result = await call;
      this.alert.recordSuccess();
      return result;
    } catch (e) {
      this.alert.recordFailure(e);
      throw e;
    }
  }

  evaluatePreGate(question: string): Promise<PreGateResult> {
    return this.track(this.preGate(question));
  }

  evaluatePostGate(question: string, chunks: RetrievedChunk[]): Promise<PostGateResult> {
    return this.track(this.postGate(question, chunks));
  }

  private async preGate(question: string): Promise<PreGateResult> {
    const t = performance.now();
    const res = await this.client.systemOne(
      {
        state: question,
        questions: {
          scope: choice("家電の取扱説明書チャットボットに届いたこのメッセージを分類してください", SCOPE_CRITERIA),
          appliance: choice("この質問が対象としている家電", APPLIANCE_CRITERIA),
        },
      },
      REQUEST_OPTIONS,
    );
    const latencyMs = Math.round(performance.now() - t);
    const { choice: top, probabilities: p } = res.answers.scope;
    const { safetyMinProbability, outOfScopeMinProbability, applianceMinProbability } = GATE_CONFIG.pre;

    let decision: PreGateDecision = top;
    if (p.safety_emergency >= safetyMinProbability) decision = "safety_emergency";
    else if (top === "out_of_scope" && p.out_of_scope < outOfScopeMinProbability) decision = "in_scope";
    else if (top === "safety_emergency") decision = "in_scope"; // 最上位でも確率がしきい値未満

    // 家電の判定。優先順：
    //   1. 製品名やエラーコードで 1 つに決まる → それを使う（確実。「U04 の意味は？」で不要に聞き返さない）
    //   2. 対象外の確率が低いために対象内へ格上げした質問 → 家電は判定しない（雑談に「どの製品ですか？」と聞き返さない）
    //   3. Jev の判定。最上位の家電でも確率が低ければ「特定できない」（迷ったまま 1 機種に絞ると誤答になるため）
    const { choice: topAppliance, probabilities: pa } = res.answers.appliance;
    const byKeyword = detectApplianceByNameOrCode(question);
    const downgraded = top === "out_of_scope" && decision === "in_scope";
    let applianceResult: PreGateResult["appliance"];
    let applianceNote = "";
    if (byKeyword) {
      applianceResult = { value: byKeyword, confidence: 1 };
      applianceNote = `｜家電=${APPLIANCE_LABEL[byKeyword]}（製品名・エラーコード）`;
    } else if (downgraded) {
      applianceResult = undefined;
      applianceNote = "｜家電=判定しない（対象外寄りの質問）";
    } else {
      const value: ApplianceType | "unspecified" =
        topAppliance === "unspecified" || pa[topAppliance] < applianceMinProbability ? "unspecified" : topAppliance;
      applianceResult = { value, confidence: pa[topAppliance] };
    }

    const fmt = (n: number) => n.toFixed(2);
    return {
      decision,
      confidence: p[decision],
      reason:
        `${res.model}: safety ${fmt(p.safety_emergency)} / in ${fmt(p.in_scope)} / out ${fmt(p.out_of_scope)}` +
        `｜家電 AC ${fmt(pa.air_conditioner)} / MW ${fmt(pa.microwave)} / WM ${fmt(pa.washing_machine)} / 不明 ${fmt(pa.unspecified)}` +
        applianceNote,
      latencyMs,
      appliance: applianceResult,
    };
  }

  private async postGate(question: string, chunks: RetrievedChunk[]): Promise<PostGateResult> {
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
