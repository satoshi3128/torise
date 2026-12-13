import type { SecretKey } from "../../src/env";

/** よくある入力ミスを検出する（値そのものはメッセージに含めない） */
export function validateSecret(key: SecretKey, value: string): string | null {
  if (/<[A-Z_]+>|\[YOUR-[A-Z-]*PASSWORD\]/.test(value)) {
    return "プレースホルダー（<OWNER_PASSWORD> や [YOUR-PASSWORD] など）が残っています。実際の値に置き換えてください";
  }
  if (/\s/.test(value)) return "値の途中に空白や改行が含まれています";
  if (key === "DISCORD_WEBHOOK_URL" && !/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(value)) {
    return "Discord の Webhook URL（https://discord.com/api/webhooks/<ID>/<トークン>）ではありません";
  }
  if (key === "DATABASE_URL") {
    try {
      const u = new URL(value);
      if (!/^postgres(ql)?:$/.test(u.protocol)) return "postgresql:// で始まる接続文字列ではありません";
      if (!u.password) return "接続文字列にパスワードが含まれていません";
    } catch {
      return "接続文字列として読み取れません（先頭の postgresql:// や、@ / : の位置を確認してください）";
    }
  }
  return null;
}
