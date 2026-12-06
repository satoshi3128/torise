import type { EvalCategory } from "@/data/eval-cases";
import type { PreGateDecision } from "@/rag/gates/interface";
import type { AskMode } from "@/rag/pipeline";

export const MODE_LABEL: Record<AskMode, string> = { jev: "Jev強化RAG", standard: "通常RAG" };

export const PRE_LABEL: Record<PreGateDecision, string> = {
  in_scope: "対象内",
  out_of_scope: "対象外",
  safety_emergency: "安全緊急",
};

export const CATEGORY_LABEL: Record<EvalCategory, string> = {
  in_scope: "対象内",
  out_of_scope: "対象外",
  not_documented: "記載なし",
  safety: "危険症状",
  unspecified_appliance: "機種指定なし",
};

export const ms = (n: number | null | undefined) => (n == null ? "—" : `${n.toLocaleString()}ms`);
