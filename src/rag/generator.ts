import { generateText } from "ai";
import { getChatModel } from "./llm";
import { NOT_FOUND_MESSAGE } from "./templates";
import { APPLIANCE_LABEL, type RetrievedChunk } from "./types";

const SYSTEM_PROMPT = `あなたは家電メーカー Sample Electronics のサポート担当です。
ユーザーの質問に、<manual> タグ内の取扱説明書の抜粋「だけ」を根拠に、日本語で簡潔に答えてください。
- 抜粋に書かれていないことは推測で補わないでください。
- どの抜粋にも答えが無い場合に限り、次の文だけを返してください: ${NOT_FOUND_MESSAGE}
- 一部の家電の抜粋にだけ答えがある場合は、答えのある家電について答え、ほかの家電は「〇〇の取扱説明書には記載がありません」と短く書いてください（上の定型文は使わないでください）。
- 手順は番号付きの箇条書きにしてください。
- 複数の家電の抜粋をもとに答える場合は、見出しや「エアコン：」のように、どの家電についての内容かを必ず明記してください。
- 安全に関わる注意書きがあれば省略しないでください。`;

export type GenerateResult = { answer: string; llmMs: number; inputTokens: number | null; outputTokens: number | null };

export function buildContext(chunks: RetrievedChunk[]): string {
  return chunks
    .map((c) => `<manual appliance="${APPLIANCE_LABEL[c.applianceType]}" model="${c.model}" section="${c.sourceSection}">\n${c.content}\n</manual>`)
    .join("\n");
}

export async function generateAnswer(question: string, chunks: RetrievedChunk[]): Promise<GenerateResult> {
  const t = performance.now();
  const { text, usage } = await generateText({
    model: getChatModel(),
    system: SYSTEM_PROMPT,
    prompt: `${buildContext(chunks)}\n\n質問: ${question}`,
    temperature: 0,
  });
  return {
    answer: text.trim(),
    llmMs: Math.round(performance.now() - t),
    inputTokens: usage.inputTokens ?? null,
    outputTokens: usage.outputTokens ?? null,
  };
}
