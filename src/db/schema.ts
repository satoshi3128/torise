import { index, pgSchema, text, uuid, vector } from "drizzle-orm/pg-core";

/**
 * Supabase の個人開発用プロジェクトを複数のアプリで共有するため、テーブルはアプリ専用のスキーマに置く。
 * 権限の設計は supabase/setup-torise.sql を参照。
 */
export const toriseSchema = pgSchema("torise");

/**
 * EMBEDDING_DIM (既定 1536。gemini-embedding-2 の outputDimensionality) と一致させること。
 * 変更した場合は `pnpm db:generate` でマイグレーションを作り直す。
 */
export const EMBEDDING_DIMENSIONS = 1536;

export const manualChunks = toriseSchema.table(
  "manual_chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applianceType: text("appliance_type").notNull(), // 'air_conditioner' | 'microwave' | 'washing_machine'
    model: text("model").notNull(), // 例: 'SAMPLE-AC-2026'
    category: text("category").notNull(), // 'maintenance' | 'troubleshooting' | 'safety' | 'operation'
    sourceSection: text("source_section").notNull(), // 例: 'フィルターのお手入れ（P.24）'
    content: text("content").notNull(),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
  },
  (t) => [index("manual_chunks_embedding_hnsw").using("hnsw", t.embedding.op("vector_cosine_ops"))],
);

export type ManualChunkRow = typeof manualChunks.$inferSelect;
export type NewManualChunkRow = typeof manualChunks.$inferInsert;
