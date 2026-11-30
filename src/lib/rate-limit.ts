/**
 * 公開デモ用の回数制限（IP ごと + 全体）。
 *   Cloudflare Workers 上: wrangler.jsonc の ratelimits バインディング（RATE_LIMIT_IP / RATE_LIMIT_GLOBAL）
 *   next dev など、バインディングが無い環境: プロセス内メモリの固定ウィンドウ（単一プロセスでの開発用）
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { PUBLIC_DEMO_CONFIG } from "@/config";

type RateLimiterBinding = { limit(opts: { key: string }): Promise<{ success: boolean }> };
type Bindings = { RATE_LIMIT_IP?: RateLimiterBinding; RATE_LIMIT_GLOBAL?: RateLimiterBinding };

export type RateLimitResult = { ok: true } | { ok: false; scope: "ip" | "global" };

function getBindings(): Bindings | null {
  try {
    return getCloudflareContext().env as unknown as Bindings;
  } catch {
    return null; // Workers のリクエストコンテキスト外（next dev / テスト）
  }
}

const windows = new Map<string, { start: number; count: number }>();

function memoryLimit(key: string, limit: number, periodMs = 60_000): boolean {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start >= periodMs) {
    windows.set(key, { start: now, count: 1 });
    return true;
  }
  w.count++;
  return w.count <= limit;
}

export async function checkRateLimit(ip: string): Promise<RateLimitResult> {
  const b = getBindings();
  if (b?.RATE_LIMIT_IP && b.RATE_LIMIT_GLOBAL) {
    if (!(await b.RATE_LIMIT_IP.limit({ key: ip })).success) return { ok: false, scope: "ip" };
    if (!(await b.RATE_LIMIT_GLOBAL.limit({ key: "global" })).success) return { ok: false, scope: "global" };
    return { ok: true };
  }
  if (!memoryLimit(`ip:${ip}`, PUBLIC_DEMO_CONFIG.rateLimitPerIpPerMinute)) return { ok: false, scope: "ip" };
  if (!memoryLimit("global", PUBLIC_DEMO_CONFIG.rateLimitGlobalPerMinute)) return { ok: false, scope: "global" };
  return { ok: true };
}

export function clientIp(req: Request): string {
  return (
    req.headers.get("cf-connecting-ip") ??
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("x-real-ip") ??
    "local"
  );
}
