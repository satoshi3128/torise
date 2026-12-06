/**
 * API キーなしで動くルールベースのゲート（開発・テスト・Jev との比較用）。
 *   前段: 危険症状のキーワード → safety_emergency / 家電に関する語が 1 つも無い → out_of_scope
 *   後段: 類似度のしきい値 + 「質問中の固有の語（カタカナ語・エラーコード）がチャンクに出てくるか」
 */
import { GATE_CONFIG, RAG_CONFIG } from "@/config";
import type { RetrievedChunk } from "../types";
import type { DecisionGate, PostGateResult, PreGateResult } from "./interface";

/**
 * 危険症状のキーワード。前段ゲート（Jev）が失敗したときの安全網にもなるので、取りこぼし（見逃し）を避ける方向で広めに取る。
 * カタカナ・ひらがなの揺れは、照合前にカタカナをひらがなに変換して吸収する（パターンはひらがなと漢字で書く）。
 */
const SAFETY_PATTERNS: Array<[RegExp, string]> = [
  [/焦げ(臭|くさ)|こげ(臭|くさ)|焦げたにおい|こげたにおい|焦げ付いたにおい/, "焦げ臭い"],
  [/煙|発煙|けむり/, "煙"],
  [/火花|ひばな|すぱーく|ばちばち/, "火花"],
  [/火が(出|で)|ひが(出|で)|発火|燃え|もえて|炎|ほのお/, "発火"],
  [/感電|びりびり|ぴりぴり|漏電/, "感電"],
  [/異臭|焼けたにおい|やけたにおい|焼けるにおい/, "異臭"],
  [/(異常|すごく|とても|かなり)(に)?(熱|あつ)く/, "異常発熱"],
];

/** NFKC で全角・半角をそろえ、カタカナをひらがなに変換する（照合用） */
function normalizeForSafety(text: string): string {
  return text.normalize("NFKC").replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

const DOMAIN_TERMS =
  /エアコン|冷房|暖房|除湿|送風|室内機|室外機|リモコン|ルーバー|フィルター|レンジ|加熱|温め|あたため|解凍|庫内|容器|ラップ|洗濯|脱水|すすぎ|槽|糸くず|洗剤|柔軟剤|排水|給水|水漏れ|エラー|表示|点滅|掃除|お手入れ|手入れ|故障|修理|異音|音が|振動|タイマー|運転|コース|設定|取扱説明書|取説|SAMPLE-/i;

/** チャンクに出てこない場合に「根拠なし」とみなす語。家電名などの一般語は除く */
const GENERIC_TERMS = new Set(["エアコン", "レンジ", "電子レンジ", "リモコン", "エラー", "コード", "エラーコード", "コース", "タイマー"]);
const ERROR_CODE = /\b[A-Z]{1,2}\d{1,3}\b/g;
const KATAKANA_WORD = /[ァ-ヶー]{3,}/g;

const now = () => performance.now();

/**
 * 危険症状のキーワード判定。Mock の前段と、Jev が失敗したときのパイプラインの安全側フォールバックで共有する。
 */
export function detectSafetyEmergency(question: string): { hit: boolean; labels: string[] } {
  const q = normalizeForSafety(question);
  const labels = SAFETY_PATTERNS.filter(([re]) => re.test(q)).map(([, label]) => label);
  return { hit: labels.length > 0, labels };
}

export function keyTerms(question: string): string[] {
  const normalized = question.normalize("NFKC");
  const codes = normalized.match(ERROR_CODE) ?? [];
  const katakana = (normalized.match(KATAKANA_WORD) ?? []).filter((w) => !GENERIC_TERMS.has(w));
  return [...new Set([...codes, ...katakana])];
}

export class MockDecisionGate implements DecisionGate {
  readonly name = "mock";

  async evaluatePreGate(question: string): Promise<PreGateResult> {
    const t = now();
    const q = question.normalize("NFKC");
    const safety = detectSafetyEmergency(q);
    if (safety.hit) {
      return { decision: "safety_emergency", confidence: 0.95, reason: `危険症状のキーワード: ${safety.labels.join("・")}`, latencyMs: Math.round(now() - t) };
    }
    if (!DOMAIN_TERMS.test(q)) {
      return { decision: "out_of_scope", confidence: 0.8, reason: "家電・取扱説明書に関する語が含まれていない", latencyMs: Math.round(now() - t) };
    }
    return { decision: "in_scope", confidence: 0.8, reason: "家電に関する語を含む", latencyMs: Math.round(now() - t) };
  }

  async evaluatePostGate(question: string, chunks: RetrievedChunk[]): Promise<PostGateResult> {
    const t = now();
    const { minTopSimilarity, minChunkSimilarity, maxGapFromTop } = GATE_CONFIG.mock;
    const top = chunks[0]?.similarity ?? 0;
    const done = (r: Omit<PostGateResult, "latencyMs">): PostGateResult => ({ ...r, latencyMs: Math.round(now() - t) });

    if (top < minTopSimilarity) {
      return done({ sufficient: false, selectedChunkIds: [], confidence: top, reason: `最上位の類似度 ${top.toFixed(2)} < ${minTopSimilarity}` });
    }
    const selected = chunks
      .filter((c) => c.similarity >= minChunkSimilarity && top - c.similarity <= maxGapFromTop)
      .slice(0, RAG_CONFIG.maxContextChunks);

    const text = selected.map((c) => `${c.sourceSection} ${c.content}`.normalize("NFKC")).join("\n");
    const missing = keyTerms(question).filter((term) => !text.includes(term));
    if (missing.length) {
      return done({ sufficient: false, selectedChunkIds: [], confidence: top, reason: `質問中の語が取説に見つからない: ${missing.join("・")}` });
    }
    return done({
      sufficient: true,
      selectedChunkIds: selected.map((c) => c.id),
      confidence: top,
      reason: `類似度 ${top.toFixed(2)} で ${selected.length} 件を採用`,
    });
  }
}
