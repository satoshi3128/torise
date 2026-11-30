/**
 * LLM / Embedding プロバイダー（Google Gemini API, AI Studio 無料枠）。
 * モデル名は環境変数（LLM_MODEL / EMBEDDING_MODEL）で差し替えられる。
 */
import { createGoogle, type GoogleEmbeddingModelOptions } from "@ai-sdk/google";
import { embed, embedMany } from "ai";
import { EMBEDDING_CONFIG } from "@/config";
import { getEnv } from "@/env";

let provider: ReturnType<typeof createGoogle> | undefined;

function getProvider() {
  if (!provider) {
    const { GOOGLE_GENERATIVE_AI_API_KEY } = getEnv();
    if (!GOOGLE_GENERATIVE_AI_API_KEY) {
      throw new Error("GOOGLE_GENERATIVE_AI_API_KEY が未設定です（pnpm secrets set GOOGLE_GENERATIVE_AI_API_KEY）");
    }
    provider = createGoogle({ apiKey: GOOGLE_GENERATIVE_AI_API_KEY });
  }
  return provider;
}

export function getChatModel() {
  return getProvider()(getEnv().LLM_MODEL);
}

function embeddingOptions() {
  return {
    google: { outputDimensionality: getEnv().EMBEDDING_DIM } satisfies GoogleEmbeddingModelOptions,
  };
}

/** 検索クエリ（ユーザーの質問）を埋め込む */
export async function embedQuery(question: string): Promise<number[]> {
  const { embedding } = await embed({
    model: getProvider().embedding(getEnv().EMBEDDING_MODEL),
    value: EMBEDDING_CONFIG.queryPrefix(question),
    providerOptions: embeddingOptions(),
  });
  return embedding;
}

/** 取説チャンクを一括で埋め込む（batchEmbedContents を使うので、チャンクごとに 1 ベクトルになる） */
export async function embedDocuments(docs: ReadonlyArray<{ title: string; text: string }>): Promise<number[][]> {
  const { embeddings } = await embedMany({
    model: getProvider().embedding(getEnv().EMBEDDING_MODEL),
    values: docs.map((d) => EMBEDDING_CONFIG.documentPrefix(d.title, d.text)),
    providerOptions: embeddingOptions(),
  });
  return embeddings;
}
