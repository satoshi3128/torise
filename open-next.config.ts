import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// ISR や画像最適化は使わないので、既定（インクリメンタルキャッシュなし）にする
export default defineCloudflareConfig({});
