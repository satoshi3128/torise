import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: ".env.local" });

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL! },
  // アプリ専用スキーマだけを管理する（共有プロジェクトの他アプリや Supabase 標準スキーマには触れない）
  schemaFilter: ["torise"],
  // マイグレーション履歴もアプリ専用スキーマに置く（既定の "drizzle" スキーマだと他アプリとぶつかる）
  migrations: { schema: "torise", table: "__drizzle_migrations" },
});
