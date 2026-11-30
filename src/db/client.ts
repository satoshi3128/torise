import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getEnv } from "@/env";
import * as schema from "./schema";

type Db = NodePgDatabase<typeof schema>;

// Next.js の開発時ホットリロードで Pool が増殖しないよう globalThis にキャッシュする
const globalForDb = globalThis as unknown as { __pool?: Pool; __db?: Db };

export function getPool(): Pool {
  if (!globalForDb.__pool) {
    const url = getEnv().DATABASE_URL;
    globalForDb.__pool = new Pool({
      connectionString: url,
      max: 5,
      // Supabase 本番は SSL 必須。ローカル (127.0.0.1) は SSL なし
      ssl: /127\.0\.0\.1|localhost/.test(url) ? false : { rejectUnauthorized: false },
    });
  }
  return globalForDb.__pool;
}

export function getDb(): Db {
  if (!globalForDb.__db) {
    globalForDb.__db = drizzle(getPool(), { schema });
  }
  return globalForDb.__db;
}
