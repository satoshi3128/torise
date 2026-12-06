/**
 * pnpm eval のレポート用の小さな集計関数（DB・ネットワークに依存しないのでテストできる）
 */
import type { AskManualResponse } from "@/rag/pipeline";
import { isNotFoundAnswer } from "@/rag/templates";
import { APPLIANCE_LABEL } from "@/rag/types";

/**
 * ゲートと LLM の不一致：後段ゲートは「根拠あり」と判定したのに、LLM は「記載なし」と答えた（issue #8）。
 * 後段ゲートを通らない回（standard モード、前段で打ち切り、後段のフォールバック）は数えない。
 * 一部の家電にだけ「記載がありません」と書いた回答は、不一致に数えない（isNotFoundAnswer）。
 */
export function isGateLlmMismatch(res: AskManualResponse): boolean {
  return res.debug.postGate?.sufficient === true && isNotFoundAnswer(res.answer);
}

/** 引用（回答の根拠）がどの家電の取説から来たか。出てきた順に重複なしで表示名を返す */
export function citedAppliances(res: AskManualResponse): string[] {
  return [...new Set(res.citations.map((c) => APPLIANCE_LABEL[c.applianceType]))];
}
