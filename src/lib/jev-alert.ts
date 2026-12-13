/**
 * Jev（TypeSafe AI）の失敗が続いたら Discord に通知し、残高と API キーの確認を促す。
 *
 * 残高（デポジット）が尽きたときに API が何を返すかは公開されていない（2026-12 時点）。
 * そこで残高切れそのものを判定せず、「人が確認すべき失敗」（408・429 を除く 4xx）が続いたことを知らせる。
 * 混雑や一時的な障害（408・429・529・5xx・タイムアウト・接続エラー）は数えない。
 *
 * Jev が失敗してもパイプラインはフォールバックして答え続けるので、利用者にはエラーが見えない。
 * そのため、運営する側が気付くための通知が要る。
 *
 * 回数はインスタンス（Workers の isolate）ごとに数える。通知は応答のあとに送り、送れなくても回答には影響しない。
 * Webhook の URL（DISCORD_WEBHOOK_URL）が無ければ、数えるだけで通知しない。
 */
import { JEV_ALERT_CONFIG } from "@/config";
import { sendToDiscord } from "./notify";

/** 人が確認すべき失敗か（残高切れ・API キーの誤り・権限など、待っても直らないもの） */
export function isAccountSideJevError(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function describe(e: unknown): string {
  const o = (e ?? {}) as { status?: unknown; requestId?: unknown };
  const parts = [`HTTP ${String(o.status)}`];
  if (typeof o.requestId === "string") parts.push(`request_id: ${o.requestId}`);
  return parts.join("、");
}

type AlertOptions = {
  /** この回数続けて失敗したら通知する */
  consecutiveFailures: number;
  /** 一度通知したら、この時間は通知しない */
  cooldownMs: number;
  send: (message: string) => void;
  now?: () => number;
};

export type JevAlert = {
  /** ゲートの呼び出しが成功したとき */
  recordSuccess(): void;
  /** ゲートの呼び出しが失敗したとき。数える対象の失敗だけを数える */
  recordFailure(e: unknown): void;
};

export function createJevAlert(options: AlertOptions): JevAlert {
  const now = options.now ?? Date.now;
  let failures = 0;
  let lastSentAt = Number.NEGATIVE_INFINITY;

  return {
    recordSuccess() {
      failures = 0;
    },
    recordFailure(e) {
      // 混雑や一時的な障害は、数えも数え直しもしない
      if (!isAccountSideJevError(e)) return;
      failures++;
      if (failures < options.consecutiveFailures) return;
      if (now() - lastSentAt < options.cooldownMs) return;
      lastSentAt = now();
      options.send(
        `⚠️ torise：Jev のエラーが ${failures} 回続いています（${describe(e)}）。` +
          "TypeSafe AI のコンソールで、残高（デポジット）と API キーを確認してください。" +
          "そのあいだ、Jev 強化 RAG は通常 RAG と同じ動きで答えています。",
      );
    },
  };
}

/** アプリ全体（このインスタンス）で 1 つ */
export const jevAlert = createJevAlert({ ...JEV_ALERT_CONFIG, send: (message) => sendToDiscord("jev-alert", message) });
