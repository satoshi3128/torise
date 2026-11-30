/**
 * 厳密な回数制限を行う Durable Object。
 *
 * Workers の Rate Limiting バインディングはデータセンターごと・近似で数えるため、少ない上限では超過して通ってしまう
 * （本番で 1 分 10 回の設定に対して 25 回連続で通った）。そこで、すべてのリクエストの判定を 1 つの Durable Object
 * （名前 "chat"）に集め、単一スレッドで順番に数える。
 *
 * - 判定ロジックは src/lib/rate-window.ts（スライディングウィンドウ・ログ方式）
 * - IP アドレスは保存しない。オブジェクト内で一度だけ生成するソルトで SHA-256 にかけたハッシュをキーにする
 * - 期限切れの記録は Alarm で定期的に削除する
 */
import { DurableObject } from "cloudflare:workers";
import { decide, GLOBAL_KEY, isExpired, type LimitDecision, type LimitRules, type RequestLog } from "../lib/rate-window";

const CLEANUP_INTERVAL_MS = 10 * 60_000;
const SALT_KEY = "meta:salt";
const IP_PREFIX = "ip:";

export class ChatRateLimiter extends DurableObject {
  private salt: string | undefined;

  async check(ip: string, rules: LimitRules): Promise<LimitDecision> {
    // 判定は「読む → 数える → 書く」を 1 つの単位として直列に行う（並行リクエストで数え漏れが出ないように）
    return this.ctx.blockConcurrencyWhile(async () => {
      const ipKey = await this.ipKey(ip);
      const now = Date.now();
      const stored = await this.ctx.storage.get<RequestLog>([ipKey, GLOBAL_KEY]);
      const changed = new Map<string, RequestLog>();
      const decision = decide(
        { get: (k) => changed.get(k) ?? stored.get(k), set: (k, v) => void changed.set(k, v) },
        ipKey,
        rules,
        now,
      );
      await this.ctx.storage.put(Object.fromEntries(changed));
      if ((await this.ctx.storage.getAlarm()) === null) {
        await this.ctx.storage.setAlarm(now + CLEANUP_INTERVAL_MS);
      }
      return decision;
    });
  }

  /** 期限切れの記録を削除する。記録が残っている間は次の Alarm を予約する */
  async alarm(): Promise<void> {
    const now = Date.now();
    const maxPeriod = CLEANUP_INTERVAL_MS; // ルールの期間（60 秒）より十分長い
    const logs = await this.ctx.storage.list<RequestLog>({ prefix: IP_PREFIX });
    const expired = [...logs].filter(([, log]) => isExpired(log, now, maxPeriod)).map(([k]) => k);
    if (expired.length) await this.ctx.storage.delete(expired);
    if (logs.size > expired.length) await this.ctx.storage.setAlarm(now + CLEANUP_INTERVAL_MS);
  }

  private async ipKey(ip: string): Promise<string> {
    if (!this.salt) {
      this.salt = (await this.ctx.storage.get<string>(SALT_KEY)) ?? undefined;
      if (!this.salt) {
        this.salt = crypto.randomUUID();
        await this.ctx.storage.put(SALT_KEY, this.salt);
      }
    }
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${this.salt}:${ip}`));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    return `${IP_PREFIX}${hex.slice(0, 32)}`;
  }
}
