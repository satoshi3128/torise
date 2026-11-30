/**
 * 公開デモ用の回数制限（IP ごと + 全体）。2 段構えで判定する。
 *
 *   1 段目: Workers Rate Limiting バインディング（RATE_LIMIT_IP / RATE_LIMIT_GLOBAL）
 *           データセンターごとの近似カウント。大量アクセスを手前で安く止める（厳密ではない）。
 *   2 段目: Durable Object（CHAT_LIMITER）。全リクエストを 1 つのオブジェクトで数える厳密な制限。
 *           Durable Object がエラーになった場合は 1 段目の結果だけで通す（デモを止めないため）。
 *
 * バインディングが無い環境（next dev / テスト）では、プロセス内メモリで同じロジックを使って判定する。
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { PUBLIC_DEMO_CONFIG } from "@/config";
import { decide, type LimitDecision, type LimitRules, type RequestLog } from "./rate-window";

type RateLimiterBinding = { limit(opts: { key: string }): Promise<{ success: boolean }> };
type ChatLimiterStub = { check(ip: string, rules: LimitRules): Promise<LimitDecision> };
type ChatLimiterNamespace = { idFromName(name: string): unknown; get(id: unknown): ChatLimiterStub };
type Bindings = {
  RATE_LIMIT_IP?: RateLimiterBinding;
  RATE_LIMIT_GLOBAL?: RateLimiterBinding;
  CHAT_LIMITER?: ChatLimiterNamespace;
};

export type RateLimitResult = LimitDecision;

export const LIMIT_RULES: LimitRules = {
  ip: { limit: PUBLIC_DEMO_CONFIG.rateLimitPerIpPerMinute, periodMs: 60_000 },
  global: { limit: PUBLIC_DEMO_CONFIG.rateLimitGlobalPerMinute, periodMs: 60_000 },
};

function getBindings(): Bindings | null {
  try {
    return getCloudflareContext().env as unknown as Bindings;
  } catch {
    return null; // Workers のリクエストコンテキスト外（next dev / テスト）
  }
}

// ---- next dev 用: プロセス内メモリ（単一プロセスでの開発用） ----
const memoryLogs = new Map<string, RequestLog>();
function memoryCheck(ip: string): LimitDecision {
  return decide(
    { get: (k) => memoryLogs.get(k), set: (k, v) => void memoryLogs.set(k, v) },
    `ip:${ip}`,
    LIMIT_RULES,
    Date.now(),
  );
}

export async function checkRateLimit(ip: string): Promise<RateLimitResult> {
  const b = getBindings();
  if (!b) return memoryCheck(ip);

  // 1 段目: 近似（データセンターごと）
  if (b.RATE_LIMIT_IP && !(await b.RATE_LIMIT_IP.limit({ key: ip })).success) {
    return { ok: false, scope: "ip", retryAfterSec: 60 };
  }
  if (b.RATE_LIMIT_GLOBAL && !(await b.RATE_LIMIT_GLOBAL.limit({ key: "global" })).success) {
    return { ok: false, scope: "global", retryAfterSec: 60 };
  }

  // 2 段目: 厳密（Durable Object）
  if (!b.CHAT_LIMITER) {
    // 設定漏れ（wrangler.jsonc の env に durable_objects が無いなど）。黙って通さず、ログに残す
    console.error("[rate-limit] CHAT_LIMITER binding is missing; only the approximate limit is applied");
    return { ok: true };
  }
  try {
    return await b.CHAT_LIMITER.get(b.CHAT_LIMITER.idFromName("chat")).check(ip, LIMIT_RULES);
  } catch (e) {
    console.error("[rate-limit] Durable Object unavailable, falling back to approximate limit", e);
    return { ok: true };
  }
}

export function clientIp(req: Request): string {
  return (
    req.headers.get("cf-connecting-ip") ??
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("x-real-ip") ??
    "local"
  );
}
