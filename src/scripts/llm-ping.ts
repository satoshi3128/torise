/**
 * Gemini API（生成と Embedding）の認証と疎通の確認。 `pnpm llm:ping`
 */
import "./_load-env";
import { generateText } from "ai";
import { getEnv } from "@/env";
import { embedDocuments, embedQuery, getChatModel } from "@/rag/llm";

async function main() {
  const env = getEnv();
  if (!env.GOOGLE_GENERATIVE_AI_API_KEY) {
    console.log("GOOGLE_GENERATIVE_AI_API_KEY が未設定のためスキップしました（pnpm secrets set GOOGLE_GENERATIVE_AI_API_KEY）");
    return;
  }

  let t = performance.now();
  const { text, usage } = await generateText({
    model: getChatModel(),
    prompt: "エアコンのフィルター掃除の目安を、20文字以内の日本語で答えてください。",
  });
  console.log(`[gen   ${env.LLM_MODEL}] ${Math.round(performance.now() - t)}ms  "${text.trim()}"  tokens=${usage.totalTokens ?? "?"}`);

  t = performance.now();
  const q = await embedQuery("フィルター掃除の頻度は？");
  const [d] = await embedDocuments([{ title: "フィルターのお手入れ（P.24）", text: "フィルターは2週間に1回を目安に掃除してください。" }]);
  const dot = q.reduce((s, v, i) => s + v * (d?.[i] ?? 0), 0);
  const norm = Math.sqrt(q.reduce((s, v) => s + v * v, 0));
  console.log(
    `[embed ${env.EMBEDDING_MODEL}] ${Math.round(performance.now() - t)}ms  dim=${q.length} (expected ${env.EMBEDDING_DIM})  |q|=${norm.toFixed(3)}  cos(q,d)=${dot.toFixed(3)}`,
  );
  if (q.length !== env.EMBEDDING_DIM) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
