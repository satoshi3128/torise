export type ApplianceType = "air_conditioner" | "microwave" | "washing_machine";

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
