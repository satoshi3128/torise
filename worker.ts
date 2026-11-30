/**
 * Cloudflare Workers のエントリーポイント。
 * OpenNext が生成する Worker（.open-next/worker.js）をそのまま使い、厳密な回数制限用の Durable Object を追加で公開する。
 * （.open-next/worker.js は `opennextjs-cloudflare build` で生成されるため、型チェックの時点では存在しない）
 */
// eslint-disable-next-line @typescript-eslint/ban-ts-comment -- ビルド時に生成されるファイル
// @ts-ignore
import { default as handler } from "./.open-next/worker.js";

export default {
  fetch: handler.fetch,
} satisfies ExportedHandler;

export { ChatRateLimiter } from "./src/worker/rate-limiter";
