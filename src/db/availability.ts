/**
 * DB が使えないときに、利用者へ「待てば直るのか」を伝えるための判定（サーキットブレーカー）。
 *
 * - 一時的（temporary）：単発の失敗。接続の失敗だけ 1 回リトライし、それでも失敗したとき
 * - 継続中（ongoing）  ：同じインスタンスで連続して失敗した、または待っても直らない種類のエラー（接続拒否・認証エラーなど）。
 *                       ブレーカーを open にし、openMs のあいだは DB に問い合わせずにすぐ失敗を返す
 *
 * 状態はインスタンス（Workers の isolate / Node のプロセス）ごとに持つ。全体で共有はしない
 * （共有すると毎回のリクエストに往復が増える。デモの規模なら、各インスタンスが数回の失敗で open になれば十分）。
 */
import { DB_AVAILABILITY_CONFIG } from "@/config";
import { createThrottle, sendToDiscord } from "@/lib/notify";

export type DbUnavailableState = "temporary" | "ongoing";

export class DbUnavailableError extends Error {
  override name = "DbUnavailableError";
  constructor(
    readonly state: DbUnavailableState,
    options?: { cause?: unknown },
  ) {
    super(`database unavailable (${state})`, options);
  }
}

/**
 * エラーの種類。
 * - permanent：待っても直らない（接続先が無い・拒否された・認証に失敗した）
 * - transient：接続が切れた・混み合っているなど、すぐにもう一度試せば通ることがある
 * - timeout  ：時間切れ。すでに待たせているのでリトライしない
 * - query    ：SQL の誤りなど、DB の可用性とは関係ない（ブレーカーに数えない）
 */
export type DbErrorKind = "permanent" | "transient" | "timeout" | "query";

/** SQLSTATE のうち、待っても直らないもの（28 = 認証、3D000 = DB が無い、3F000 = スキーマが無い） */
const PERMANENT_SQLSTATE = /^(28|3D000$|3F000$)/;
/** SQLSTATE のうち、接続や負荷の問題（08 = 接続、53 = 資源不足、57P = 管理者による停止など） */
const CONNECTION_SQLSTATE = /^(08|53|57P)/;
const PERMANENT_ERRNO = new Set(["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH"]);
const PERMANENT_MESSAGE = /tenant or user not found|password authentication failed|no pg_hba\.conf entry|connection refused|getaddrinfo ENOTFOUND/i;
const TIMEOUT_MESSAGE = /timeout|timed out/i;

/** e とその cause をたどった一覧（drizzle は pg のエラーを "Failed query: ..." で包み、元のエラーを cause に入れる） */
function causeChain(e: unknown): Array<{ code: string; message: string }> {
  const chain: Array<{ code: string; message: string }> = [];
  const seen = new Set<unknown>();
  let cur: unknown = e;
  while (cur != null && !seen.has(cur) && chain.length < 5) {
    seen.add(cur);
    const o = cur as { code?: unknown; message?: unknown; cause?: unknown };
    chain.push({
      code: typeof o.code === "string" ? o.code : "",
      message: typeof o.message === "string" ? o.message : String(cur),
    });
    cur = typeof cur === "object" ? o.cause : undefined;
  }
  return chain;
}

export function classifyDbError(e: unknown): DbErrorKind {
  const chain = causeChain(e);
  const any = (test: (x: { code: string; message: string }) => boolean) => chain.some(test);

  if (any((x) => PERMANENT_ERRNO.has(x.code) || PERMANENT_SQLSTATE.test(x.code) || PERMANENT_MESSAGE.test(x.message))) {
    return "permanent";
  }
  if (any((x) => x.code === "ETIMEDOUT" || TIMEOUT_MESSAGE.test(x.message))) return "timeout";
  if (any((x) => CONNECTION_SQLSTATE.test(x.code))) return "transient";
  // 5 文字の SQLSTATE が付いていて、上のどれでもなければ SQL 側の誤り
  if (any((x) => /^[0-9A-Z]{5}$/.test(x.code))) return "query";
  // SQLSTATE の無いソケットのエラー（ECONNRESET、Connection terminated など）は一時的とみなす
  return "transient";
}

/** ログ用に、いちばん元のエラーだけを短く表す（包んだエラーのメッセージには、クエリと埋め込みベクトルが丸ごと入るため） */
export function describeDbError(e: unknown): string {
  const root = causeChain(e).at(-1);
  if (!root) return "unknown";
  return root.code ? `${root.code}: ${root.message}` : root.message;
}

type BreakerOptions = {
  /** 連続でこの回数失敗したら open にする */
  failureThreshold: number;
  /** open にしてから、次に DB を試すまでの時間 */
  openMs: number;
  /** 接続の失敗（transient）のときに、もう一度試すまでの待ち時間。0 ならリトライしない */
  retryDelayMs: number;
  /** open に切り替わったとき（「継続中」になったとき）に呼ぶ。例外を投げても判定には影響させない */
  onOpen?: (cause: unknown) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export type DbBreaker = {
  run<T>(fn: () => Promise<T>): Promise<T>;
  /** open なら DbUnavailableError（継続中）を投げる。DB の前に重い処理（Embedding の作成など）があるときに先に呼ぶ */
  assertNotOpen(): void;
  /** テスト・ログ用 */
  snapshot(): { consecutiveFailures: number; open: boolean };
};

export function createDbBreaker(options: BreakerOptions): DbBreaker {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let consecutiveFailures = 0;
  let openUntil = 0;

  const isOpen = () => openUntil > now();

  const fail = (kind: DbErrorKind, cause: unknown): DbUnavailableError => {
    consecutiveFailures = kind === "permanent" ? Math.max(consecutiveFailures + 1, options.failureThreshold) : consecutiveFailures + 1;
    if (consecutiveFailures >= options.failureThreshold) {
      openUntil = now() + options.openMs;
      try {
        options.onOpen?.(cause);
      } catch (e) {
        console.error("[db] onOpen failed", e);
      }
      return new DbUnavailableError("ongoing", { cause });
    }
    return new DbUnavailableError("temporary", { cause });
  };

  return {
    async run(fn) {
      // open の間は問い合わせない。openMs が過ぎたら 1 回だけ試し（half-open）、失敗すればまた open に戻る
      if (isOpen()) throw new DbUnavailableError("ongoing");

      for (let attempt = 1; ; attempt++) {
        try {
          const result = await fn();
          consecutiveFailures = 0;
          openUntil = 0;
          return result;
        } catch (e) {
          const kind = classifyDbError(e);
          if (kind === "query") throw e;
          if (kind === "transient" && attempt === 1 && options.retryDelayMs > 0) {
            await sleep(options.retryDelayMs);
            continue;
          }
          throw fail(kind, e);
        }
      }
    },
    assertNotOpen() {
      if (isOpen()) throw new DbUnavailableError("ongoing");
    },
    snapshot: () => ({ consecutiveFailures, open: isOpen() }),
  };
}

/** 「継続中」になったときの Discord への通知。open の 60 秒ごとの再試行で何度も送らないよう、間隔を空ける */
const allowDbAlert = createThrottle(DB_AVAILABILITY_CONFIG.alertCooldownMs);

export function dbAlertMessage(cause: unknown): string {
  return (
    `⚠️ torise：DB（Supabase）に接続できない状態が続いています（${describeDbError(cause).slice(0, 200)}）。` +
    "Supabase のダッシュボードで、プロジェクトが一時停止していないか確認してください。" +
    "そのあいだ、取扱説明書の検索が必要な質問には「ご利用いただけない」と表示しています。"
  );
}

/** アプリ全体（このインスタンス）で 1 つのブレーカー */
export const dbBreaker = createDbBreaker({
  ...DB_AVAILABILITY_CONFIG,
  onOpen: (cause) => {
    if (allowDbAlert()) sendToDiscord("db-alert", dbAlertMessage(cause));
  },
});
