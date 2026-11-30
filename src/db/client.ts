import { getCloudflareContext } from "@opennextjs/cloudflare";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Client, Pool } from "pg";
import { getEnv } from "@/env";
import * as schema from "./schema";

type Db = NodePgDatabase<typeof schema>;
type HyperdriveBinding = { connectionString: string };

/** Cloudflare Workers（OpenNext / wrangler dev）上で動いているか */
const isWorkers = typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";

function sslFor(url: string) {
  // ローカル（127.0.0.1）と Hyperdrive 経由は SSL なし。Supabase へ直接つなぐ場合は SSL 必須
  return /127\.0\.0\.1|localhost/.test(url) ? false : { rejectUnauthorized: false };
}

// ---- Node（next dev / CLI）: プロセス内で Pool を使い回す ----
// Next.js 開発時のホットリロードで Pool が増えないよう globalThis にキャッシュする
const globalForDb = globalThis as unknown as { __pool?: Pool; __db?: Db };

export function getPool(): Pool {
  if (!globalForDb.__pool) {
    const url = getEnv().DATABASE_URL;
    globalForDb.__pool = new Pool({ connectionString: url, max: 5, ssl: sslFor(url) });
  }
  return globalForDb.__pool;
}

export function getDb(): Db {
  if (!globalForDb.__db) {
    globalForDb.__db = drizzle(getPool(), { schema });
  }
  return globalForDb.__db;
}

/**
 * DB を使う処理はこれ経由で呼ぶ。
 * Workers ではリクエストをまたいで I/O オブジェクト（ソケット）を共有できないため、リクエストごとに接続して閉じる。
 * 接続先は Hyperdrive バインディング（HYPERDRIVE）があればそれを、無ければ DATABASE_URL を使う。
 */
export async function withDb<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  if (!isWorkers) return fn(getDb());

  const { env } = getCloudflareContext();
  const hyperdrive = (env as unknown as { HYPERDRIVE?: HyperdriveBinding }).HYPERDRIVE;
  const url = hyperdrive?.connectionString ?? getEnv().DATABASE_URL;
  const client = new Client({ connectionString: url, ssl: hyperdrive ? false : sslFor(url) });
  await client.connect();
  try {
    return await fn(drizzle(client, { schema }));
  } finally {
    // 接続を閉じ終わるまで待つ。waitUntil で裏側に回すと、閉じる処理が続いているあいだ
    // 後続の fetch（LLM 呼び出し）が数秒止まった（ローカルの workerd で 0.7 秒 → 8 秒）。
    // 閉じたあと pg-cloudflare 1.4.1 が "This socket has been closed" を未処理として出すが、応答には影響しない。
    await client.end().catch(() => {});
  }
}
