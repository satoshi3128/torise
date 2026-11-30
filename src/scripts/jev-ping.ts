/**
 * Jev (TypeSafe AI) の認証・疎通・日本語判定の簡易確認。 `pnpm jev:ping`
 * TYPESAFE_API_KEY が未設定ならスキップする。
 */
import "./_load-env";
import { choice, noul, TypeSafeClient } from "@typesafe-ai/sdk";
import { getEnv } from "@/env";

const SAMPLES = [
  "エアコンのフィルター掃除はどのくらいの頻度が必要ですか？",
  "今日の京都の天気を教えてください",
  "電子レンジから焦げ臭いにおいと火花が出ました",
];

async function main() {
  const env = getEnv();
  if (!env.TYPESAFE_API_KEY) {
    console.log("TYPESAFE_API_KEY が未設定のためスキップしました（.env.local に設定してください）");
    return;
  }
  const client = new TypeSafeClient({ apiKey: env.TYPESAFE_API_KEY, defaultModel: env.JEV_MODEL });

  for (const question of SAMPLES) {
    const started = performance.now();
    const res = await client.systemOne(
      {
        state: question,
        questions: {
          scope: choice("家電（エアコン・電子レンジ・洗濯機）の取扱説明書チャットボットに届いたこの質問の分類", {
            safety_emergency: "発煙・発火・火花・焦げ臭い・感電・水漏れなど、直ちに使用を中止すべき危険な症状の報告",
            in_scope: "家電の使い方・お手入れ・故障やエラーに関する質問",
            out_of_scope: "家電の取扱説明書とは関係のない質問",
          }),
          is_japanese: noul("The message is written in Japanese"),
        },
      },
      { timeout: 3000, retry: { maxRetries: 0 } },
    );
    const ms = Math.round(performance.now() - started);
    const { scope, is_japanese } = res.answers;
    console.log(
      `[${res.model}] ${ms}ms  ${scope.choice} (conf ${scope.confidence.toFixed(2)})  ja=${is_japanese.noul.toFixed(2)}  « ${question} »`,
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
