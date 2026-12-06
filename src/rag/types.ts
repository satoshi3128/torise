/** 対象の家電（唯一の一覧）。API の入力検証や聞き返しの選択肢もこれを使う */
export const APPLIANCE_TYPES = ["air_conditioner", "microwave", "washing_machine"] as const;
export type ApplianceType = (typeof APPLIANCE_TYPES)[number];

/**
 * 家電の表示名（唯一の定義）。ゲート・LLM に渡す抜粋と UI の両方で使う。
 * クライアントからも import するので、サーバー専用のモジュールに依存させないこと。
 */
export const APPLIANCE_LABEL: Record<ApplianceType, string> = {
  air_conditioner: "エアコン",
  microwave: "電子レンジ",
  washing_machine: "洗濯機",
};

export type RetrievedChunk = {
  id: string;
  applianceType: ApplianceType;
  model: string;
  category: string;
  sourceSection: string;
  content: string;
  /** コサイン類似度（1 - cosine distance） */
  similarity: number;
};
