import { ChatApp } from "@/components/chat-app";
import { PUBLIC_DEMO_CONFIG } from "@/config";
import { SAMPLE_QUESTIONS } from "@/data/eval-cases";

export default function Home() {
  return (
    <>
      <header className="border-b border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <div className="mx-auto flex max-w-7xl flex-wrap items-end justify-between gap-x-6 gap-y-1 px-4 py-4 lg:px-6">
          <div>
            <h1 className="text-lg font-bold tracking-tight">家電取扱説明書 RAG × Jev</h1>
            <p className="text-sm text-zinc-500">
              Sample Electronics（架空）のエアコン・電子レンジ・洗濯機の取説に答えるチャットボット
            </p>
          </div>
          <p className="text-xs text-zinc-500">Gemini（生成・埋め込み）+ pgvector + Jev（判断ゲート）</p>
        </div>
      </header>
      <div className="mx-auto w-full max-w-7xl px-4 pt-4 lg:px-6">
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
          ⚠ デモ用です。入力内容は LLM サービスの改善に利用される場合があるため、<b>個人情報や機密情報は入力しないでください</b>。
          取説の内容は架空のもので、実在の製品とは関係ありません。
        </p>
      </div>
      <ChatApp samples={SAMPLE_QUESTIONS} maxChars={PUBLIC_DEMO_CONFIG.maxQuestionChars} />
    </>
  );
}
