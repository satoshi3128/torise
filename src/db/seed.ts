/**
 * 取説 JSON → Embedding → manual_chunks へ投入する。 `pnpm db:seed`
 * チャンク ID はキーから作る UUID v5 なので、何度実行しても同じ結果になる（JSON から消したチャンクは DB からも削除する）。
 */
import "../scripts/_load-env";
import { notInArray, sql } from "drizzle-orm";
import { embeddingTitle, flattenManuals } from "@/data/manuals";
import { getEnv } from "@/env";
import { embedDocuments } from "@/rag/llm";
import { getDb, getPool } from "./client";
import { EMBEDDING_DIMENSIONS, manualChunks } from "./schema";

async function main() {
  const env = getEnv();
  if (env.EMBEDDING_DIM !== EMBEDDING_DIMENSIONS) {
    throw new Error(`EMBEDDING_DIM (${env.EMBEDDING_DIM}) と DB スキーマの次元数 (${EMBEDDING_DIMENSIONS}) が一致しません`);
  }

  const chunks = flattenManuals();
  console.log(`chunks: ${chunks.length}（${[...new Set(chunks.map((c) => c.model))].join(", ")}）`);

  const t = performance.now();
  const embeddings = await embedDocuments(chunks.map((c) => ({ title: embeddingTitle(c), text: c.content })));
  console.log(`embedded with ${env.EMBEDDING_MODEL} (${env.EMBEDDING_DIM}d) in ${Math.round(performance.now() - t)}ms`);
  if (embeddings.length !== chunks.length || embeddings.some((e) => e.length !== EMBEDDING_DIMENSIONS)) {
    throw new Error("Embedding の件数または次元数が想定と違います");
  }

  const rows = chunks.map((c, i) => ({
    id: c.id,
    applianceType: c.applianceType,
    model: c.model,
    category: c.category,
    sourceSection: c.sourceSection,
    content: c.content,
    embedding: embeddings[i]!,
  }));

  const db = getDb();
  await db.transaction(async (tx) => {
    const removed = await tx
      .delete(manualChunks)
      .where(notInArray(manualChunks.id, rows.map((r) => r.id)))
      .returning({ id: manualChunks.id });
    await tx
      .insert(manualChunks)
      .values(rows)
      .onConflictDoUpdate({
        target: manualChunks.id,
        set: {
          applianceType: sql`excluded.appliance_type`,
          model: sql`excluded.model`,
          category: sql`excluded.category`,
          sourceSection: sql`excluded.source_section`,
          content: sql`excluded.content`,
          embedding: sql`excluded.embedding`,
        },
      });
    console.log(`upserted ${rows.length}, removed ${removed.length}`);
  });

  const [{ n } = { n: 0 }] = await db.select({ n: sql<number>`count(*)::int` }).from(manualChunks);
  console.log(`manual_chunks: ${n} rows`);
  await getPool().end();
}

main().catch(async (e) => {
  console.error(e);
  await getPool().end().catch(() => {});
  process.exit(1);
});
