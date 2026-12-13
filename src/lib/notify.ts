/**
 * 運営する側への通知（Discord の Webhook）。Jev の失敗（src/lib/jev-alert.ts）と、DB が使えないとき（src/db/availability.ts）に使う。
 * 通知先はシークレット DISCORD_WEBHOOK_URL。未登録なら送らない。送れなくても、利用者への応答には影響させない。
 */
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { getEnv } from "@/env";

/** Discord の Webhook に送る。Workers では応答のあとも送り終えるまで待つ（waitUntil） */
export function sendToDiscord(tag: string, message: string): void {
  let url = "";
  try {
    url = getEnv().DISCORD_WEBHOOK_URL;
  } catch {
    // 環境変数の読み込みに失敗しても、回答には影響させない
  }
  if (!url) {
    console.warn(`[${tag}] DISCORD_WEBHOOK_URL が未設定のため通知しません: ${message}`);
    return;
  }
  const sending = fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // allowed_mentions を空にして、本文に @everyone などが入っても誰もメンションしない
    body: JSON.stringify({ content: message, allowed_mentions: { parse: [] } }),
  })
    .then((res) => {
      if (!res.ok) console.error(`[${tag}] Discord への通知に失敗しました（HTTP ${res.status}）`);
      else console.warn(`[${tag}] Discord に通知しました`);
    })
    .catch((e: unknown) => console.error(`[${tag}] Discord への通知に失敗しました`, e));

  try {
    getCloudflareContext().ctx.waitUntil(sending);
  } catch {
    // Workers のリクエストコンテキスト外（next dev / CLI）。送信はそのまま進む
  }
}

/** 一度許したら cooldownMs のあいだは false を返す（同じ通知を何度も送らないため） */
export function createThrottle(cooldownMs: number, now: () => number = Date.now): () => boolean {
  let lastAt = Number.NEGATIVE_INFINITY;
  return () => {
    if (now() - lastAt < cooldownMs) return false;
    lastAt = now();
    return true;
  };
}
