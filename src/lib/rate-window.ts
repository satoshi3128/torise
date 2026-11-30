/**
 * 厳密な回数制限の判定ロジック（スライディングウィンドウ・ログ方式）。
 * Cloudflare に依存しない純粋な関数にして、Durable Object（src/worker/rate-limiter.ts）と単体テストから使う。
 *
 * 各キーについて「直近 periodMs 以内に受け付けたリクエストの時刻」を保持し、その件数が limit 未満なら受け付ける。
 * 固定ウィンドウと違い、ウィンドウの境目に集中して送っても上限の 2 倍まで通ることはない。
 * 拒否したリクエストは数えない（拒否され続けても回復を遅らせない）。
 */

export type LimitRule = { limit: number; periodMs: number };
export type LimitRules = { ip: LimitRule; global: LimitRule };
export type LimitDecision =
  | { ok: true }
  | { ok: false; scope: "ip" | "global"; retryAfterSec: number };

/** キーごとの受付時刻の記録（古い順） */
export type RequestLog = number[];

export interface LogStore {
  get(key: string): RequestLog | undefined;
  set(key: string, log: RequestLog): void;
}

export const GLOBAL_KEY = "global";

function prune(log: RequestLog | undefined, now: number, periodMs: number): RequestLog {
  return (log ?? []).filter((t) => t > now - periodMs);
}

function retryAfter(log: RequestLog, now: number, periodMs: number): number {
  // 最も古い記録がウィンドウから外れるまでの秒数（最低 1 秒）
  return Math.max(1, Math.ceil(((log[0] ?? now) + periodMs - now) / 1000));
}

export function decide(store: LogStore, ipKey: string, rules: LimitRules, now: number): LimitDecision {
  const ipLog = prune(store.get(ipKey), now, rules.ip.periodMs);
  if (ipLog.length >= rules.ip.limit) {
    store.set(ipKey, ipLog);
    return { ok: false, scope: "ip", retryAfterSec: retryAfter(ipLog, now, rules.ip.periodMs) };
  }
  const globalLog = prune(store.get(GLOBAL_KEY), now, rules.global.periodMs);
  if (globalLog.length >= rules.global.limit) {
    store.set(GLOBAL_KEY, globalLog);
    return { ok: false, scope: "global", retryAfterSec: retryAfter(globalLog, now, rules.global.periodMs) };
  }
  store.set(ipKey, [...ipLog, now]);
  store.set(GLOBAL_KEY, [...globalLog, now]);
  return { ok: true };
}

/** 期限切れの記録だけになったキーかどうか（Durable Object の掃除用） */
export function isExpired(log: RequestLog | undefined, now: number, periodMs: number): boolean {
  return prune(log, now, periodMs).length === 0;
}
