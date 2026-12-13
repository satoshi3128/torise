import { z } from "zod";

/**
 * 環境変数の型定義（docs/secrets.md の「Env 型による可視化」）。
 *
 * アプリは実行環境を判定せず、常に process.env だけを参照する。値をどこから入れるかは起動の仕組みが決める:
 *   - ローカル: OS キーチェーン → scripts/with-secrets.ts が子プロセスの環境変数として注入
 *   - 本番/ステージング: Cloudflare Workers の Secret / vars → OpenNext が process.env に反映
 */

/** 機密値。キーチェーンか Cloudflare Secret にだけ置く。.env* ファイルや wrangler.jsonc の vars に書かないこと */
export const REQUIRED_SECRET_KEYS = ["DATABASE_URL", "GOOGLE_GENERATIVE_AI_API_KEY", "TYPESAFE_API_KEY"] as const;
/**
 * 無くても動く機密値。wrangler.jsonc の secrets.required には入れない（未登録でもデプロイ・起動できるように）。
 * DISCORD_WEBHOOK_URL：Jev の失敗が続いたときの通知先（src/lib/jev-alert.ts）。無ければ通知しない
 */
export const OPTIONAL_SECRET_KEYS = ["DISCORD_WEBHOOK_URL"] as const;
export const SECRET_KEYS = [...REQUIRED_SECRET_KEYS, ...OPTIONAL_SECRET_KEYS] as const;
export type SecretKey = (typeof SECRET_KEYS)[number];

const EnvSchema = z.object({
  // ---- secrets ----
  DATABASE_URL: z.string().url(),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional().default(""),
  TYPESAFE_API_KEY: z.string().optional().default(""),
  DISCORD_WEBHOOK_URL: z.string().optional().default(""),
  // ---- public config（wrangler.jsonc の vars / .env.local に書いてよい） ----
  LLM_MODEL: z.string().default("gemini-3.5-flash-lite"),
  EMBEDDING_MODEL: z.string().default("gemini-embedding-2"),
  EMBEDDING_DIM: z.coerce.number().int().positive().default(1536),
  GATE_IMPL: z.enum(["mock", "jev"]).default("mock"),
  JEV_MODEL: z.string().default("jev-preview"),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | undefined;

export function getEnv(): Env {
  if (!cached) {
    const parsed = EnvSchema.safeParse(process.env);
    if (!parsed.success) {
      throw new Error(
        `Invalid environment variables:\n${z.prettifyError(parsed.error)}\n` +
          "ローカルでは `pnpm secrets set <KEY>` で OS キーチェーンに登録し、with-secrets 経由で起動してください。",
      );
    }
    cached = parsed.data;
  }
  return cached;
}
