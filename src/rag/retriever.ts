import { cosineDistance, desc, eq, sql } from "drizzle-orm";
import { RAG_CONFIG } from "@/config";
import { dbBreaker } from "@/db/availability";
import { withDb } from "@/db/client";
import { manualChunks } from "@/db/schema";
import { embedQuery } from "./llm";
import type { ApplianceType, RetrievedChunk } from "./types";

export type SearchResult = {
  chunks: RetrievedChunk[];
  /** 質問の Embedding 作成と pgvector 検索を合わせた時間 */
  searchMs: number;
  embedMs: number;
  dbMs: number;
};

/** 検索の絞り込み。applianceType を指定すると、その家電の取説だけから探す */
export type SearchFilter = { applianceType?: ApplianceType };

export async function searchManual(
  question: string,
  topK: number = RAG_CONFIG.topK,
  filter: SearchFilter = {},
): Promise<SearchResult> {
  // DB が使えないと分かっているときは、Embedding を作らない（Gemini の無料枠を使わない）
  dbBreaker.assertNotOpen();
  const t0 = performance.now();
  const embedding = await embedQuery(question);
  const t1 = performance.now();

  const similarity = sql<number>`1 - (${cosineDistance(manualChunks.embedding, embedding)})`;
  const rows = await withDb((db) =>
    db
      .select({
        id: manualChunks.id,
        applianceType: manualChunks.applianceType,
        model: manualChunks.model,
        category: manualChunks.category,
        sourceSection: manualChunks.sourceSection,
        content: manualChunks.content,
        similarity,
      })
      .from(manualChunks)
      .where(filter.applianceType ? eq(manualChunks.applianceType, filter.applianceType) : undefined)
      .orderBy(desc(similarity))
      .limit(topK),
  );
  const t2 = performance.now();

  return {
    chunks: rows.map((r) => ({ ...r, applianceType: r.applianceType as ApplianceType, similarity: Number(r.similarity) })),
    embedMs: Math.round(t1 - t0),
    dbMs: Math.round(t2 - t1),
    searchMs: Math.round(t2 - t0),
  };
}
