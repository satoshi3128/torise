import { describe, expect, it } from "vitest";
import { validateSecret } from "./validate-secret";

const ok = "postgresql://torise_owner.abcd:0123abcd@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres";

describe("validateSecret", () => {
  it("正しい接続文字列は通す", () => {
    expect(validateSecret("DATABASE_URL", ok)).toBeNull();
  });
  it.each([
    ["プレースホルダー <…>", ok.replace("0123abcd", "<OWNER_PASSWORD>")],
    ["プレースホルダー [YOUR-PASSWORD]", ok.replace("0123abcd", "[YOUR-PASSWORD]")],
    ["貼り付け制御コードの残り", `[200~${ok}`],
    ["パスワードなし", ok.replace(":0123abcd", "")],
    ["空白入り", ok.replace("@", " @")],
  ])("%s は拒否する", (_label, value) => {
    expect(validateSecret("DATABASE_URL", value)).not.toBeNull();
  });
  it("API キーは URL として検査しない", () => {
    expect(validateSecret("GOOGLE_GENERATIVE_AI_API_KEY", "dummy-api-key-for-test")).toBeNull();
  });
  it("Discord の Webhook URL は形式を検査する", () => {
    expect(validateSecret("DISCORD_WEBHOOK_URL", "https://discord.com/api/webhooks/123456789/abc-DEF_ghi")).toBeNull();
    expect(validateSecret("DISCORD_WEBHOOK_URL", "https://example.com/api/webhooks/123/abc")).not.toBeNull();
    expect(validateSecret("DISCORD_WEBHOOK_URL", "http://discord.com/api/webhooks/123/abc")).not.toBeNull();
  });
});
