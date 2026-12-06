import type { ApplianceType, RetrievedChunk } from "../types";

export type PreGateDecision = "in_scope" | "out_of_scope" | "safety_emergency";

export type PreGateResult = {
  decision: PreGateDecision;
  confidence: number;
  reason: string;
  latencyMs: number;
  /**
   * 質問が対象としている家電。特定できない・複数に当てはまる場合は "unspecified"（パイプラインが聞き返す）。
   * ゲートが判定しない場合は省略する（聞き返さず、機種で絞らずに検索する）
   */
  appliance?: { value: ApplianceType | "unspecified"; confidence: number };
};

export type PostGateResult = {
  sufficient: boolean;
  selectedChunkIds: string[];
  confidence: number;
  reason: string;
  latencyMs: number;
};

/**
 * RAG の前段・後段に置く判断ゲート。パイプラインはこのインターフェースにだけ依存し、
 * Jev（本番）と Mock（API キーなしの開発・テスト用）を差し替えられるようにする。
 */
export interface DecisionGate {
  readonly name: string;
  evaluatePreGate(question: string): Promise<PreGateResult>;
  evaluatePostGate(question: string, chunks: RetrievedChunk[]): Promise<PostGateResult>;
}
