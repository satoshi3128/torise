"use client";

import { useEffect, useRef, useState } from "react";
import type { ChatErrorBody } from "@/app/api/chat/route";
import type { SampleCategory } from "@/data/eval-cases";
import type { AskManualResponse, AskMode } from "@/rag/pipeline";
import { APPLIANCE_LABEL, type ApplianceType } from "@/rag/types";
import { APPLIANCE_MODEL, CATEGORY_LABEL, MODE_LABEL, ms } from "./labels";
import { ErrorMessage, MetricsPanel, type Outcome } from "./metrics-panel";

type ViewMode = AskMode | "compare";
type Turn = {
  id: number;
  question: string;
  /** 聞き返しのボタンで選んだ家電（この家電に絞って検索する） */
  appliance?: ApplianceType;
  view: ViewMode;
  results: Partial<Record<AskMode, Outcome>>;
};

/** 画面に出す質問文。選んだ家電を括弧で添える（例：フィルターの掃除はどれくらいの頻度ですか（エアコン）） */
const turnText = (t: Pick<Turn, "question" | "appliance">) =>
  t.appliance ? `${t.question}（${APPLIANCE_LABEL[t.appliance]}）` : t.question;

const VIEW_OPTIONS: Array<{ value: ViewMode; label: string }> = [
  { value: "jev", label: "Jev強化RAG" },
  { value: "standard", label: "通常RAG" },
  { value: "compare", label: "比較" },
];

const CATEGORY_STYLE: Record<SampleCategory, string> = {
  in_scope: "border-sky-200 hover:bg-sky-50 dark:border-sky-900 dark:hover:bg-sky-950",
  out_of_scope: "border-zinc-200 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900",
  not_documented: "border-amber-200 hover:bg-amber-50 dark:border-amber-900 dark:hover:bg-amber-950",
  safety: "border-rose-200 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950",
};

async function ask(question: string, mode: AskMode, appliance?: ApplianceType): Promise<Outcome> {
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, mode, appliance }),
    });
    const json = (await res.json()) as AskManualResponse | ChatErrorBody;
    if ("error" in json) return { status: "error", message: json.error.message, errorId: json.error.id };
    return { status: "ok", data: json };
  } catch {
    return { status: "error", message: "通信に失敗しました。ネットワークを確認してください。" };
  }
}

function AnswerBlock({ mode, outcome, compact }: { mode: AskMode; outcome: Outcome; compact: boolean }) {
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex items-center gap-2 text-xs">
        <span
          className={`rounded-full px-2 py-0.5 font-semibold ${
            mode === "jev"
              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
              : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
          }`}
        >
          {MODE_LABEL[mode]}
        </span>
        {outcome.status === "ok" && (
          <span className="font-mono tabular-nums text-zinc-500">{ms(outcome.data.metrics.totalMs)}</span>
        )}
        {outcome.status === "ok" && outcome.data.metrics.skippedSteps.length > 0 && (
          <span className="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
            SKIPPED: {outcome.data.metrics.skippedSteps.join(", ")}
          </span>
        )}
      </div>
      {outcome.status === "pending" && (
        <div className="space-y-2" aria-label="回答を生成中">
          <div className="h-3 w-3/4 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800" />
          <div className="h-3 w-1/2 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800" />
        </div>
      )}
      {outcome.status === "error" && <ErrorMessage message={outcome.message} errorId={outcome.errorId} />}
      {outcome.status === "ok" && (
        <>
          <p className={`whitespace-pre-wrap leading-relaxed ${compact ? "text-sm" : "text-[15px]"}`}>{outcome.data.answer}</p>
          {outcome.data.citations.length > 0 && (
            <ul className="flex flex-wrap gap-1.5 pt-1" aria-label="出典">
              {outcome.data.citations.map((c) => (
                <li
                  key={c.chunkId}
                  className="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-xs text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400"
                >
                  📖 {c.model}・{c.sourceSection}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/** 聞き返し（clarify）への応答。家電を選ぶと、同じ質問をその家電に絞って送り直す */
function ClarifyChoices({
  options,
  disabled,
  onSelect,
}: {
  options: ApplianceType[];
  disabled: boolean;
  onSelect: (appliance: ApplianceType) => void;
}) {
  return (
    <div className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-900 dark:bg-emerald-950/40">
      <p className="text-xs text-emerald-800 dark:text-emerald-300">
        製品を選んでください（または製品名を含めて質問を入力し直してください）
      </p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="製品の選択">
        {options.map((a) => (
          <button
            key={a}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(a)}
            className="rounded-full border border-emerald-300 bg-white px-3 py-1 text-sm font-medium text-emerald-800 transition hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800 dark:bg-zinc-900 dark:text-emerald-300 dark:hover:bg-emerald-950"
          >
            {APPLIANCE_LABEL[a]}
            <span className="ml-1.5 hidden font-mono text-[11px] font-normal text-zinc-500 sm:inline">{APPLIANCE_MODEL[a]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function ChatApp({ samples, maxChars }: { samples: Record<SampleCategory, string>; maxChars: number }) {
  const [view, setView] = useState<ViewMode>("compare");
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const nextId = useRef(1);
  const bottomRef = useRef<HTMLDivElement>(null);

  const busy = turns.some((t) => Object.values(t.results).some((o) => o?.status === "pending"));
  const selected = turns.find((t) => t.id === selectedId) ?? turns.at(-1);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [turns.length]);

  /** 聞き返しへの応答では、元の質問と同じモードで、選んだ家電を付けて送り直す（入力欄はそのまま） */
  function send(question: string, opts: { view?: ViewMode; appliance?: ApplianceType } = {}) {
    const q = question.trim();
    if (!q || busy) return;
    const id = nextId.current++;
    const turnView = opts.view ?? view;
    const appliance = opts.appliance;
    const modes: AskMode[] = turnView === "compare" ? ["standard", "jev"] : [turnView];
    const pending = Object.fromEntries(modes.map((m) => [m, { status: "pending" } as Outcome]));
    setTurns((ts) => [...ts, { id, question: q, appliance, view: turnView, results: pending }]);
    setSelectedId(id);
    if (!appliance) setInput("");
    for (const mode of modes) {
      void ask(q, mode, appliance).then((outcome) =>
        setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, results: { ...t.results, [mode]: outcome } } : t))),
      );
    }
  }

  return (
    <div className="mx-auto grid w-full max-w-7xl flex-1 gap-6 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_400px] lg:px-6">
      {/* ---- チャットペイン ---- */}
      {/* 入力欄が常に見えるよう、チャットペインは高さを固定して内側だけスクロールさせる */}
      <section className="flex h-[78dvh] min-w-0 flex-col rounded-2xl border border-zinc-200 bg-white lg:h-[calc(100dvh-12rem)] lg:min-h-[32rem] dark:border-zinc-800 dark:bg-zinc-950">
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {turns.length === 0 && (
            <div className="mx-auto max-w-xl space-y-3 py-8 text-center text-sm text-zinc-600 dark:text-zinc-400">
              <p className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                すべての質問を LLM に送らない RAG
              </p>
              <p>
                判断モデル <b>Jev</b> が、検索の前に「対象外・危険な症状か」、検索の後に「取説に答えが書かれているか」を判定します。
                不要なステップを飛ばすことで、速く・安く・ハルシネーションを抑えて答えます。
              </p>
              <p>下のサンプル質問を「比較」モードで送ると、通常の RAG との違いが右のパネルに表示されます。</p>
            </div>
          )}
          {turns.map((t) => {
            const modes = (["standard", "jev"] as const).filter((m) => t.results[m]);
            const isSelected = selected?.id === t.id;
            const clarify = modes
              .map((m) => t.results[m])
              .find((o) => o?.status === "ok" && o.data.clarify);
            const clarifyOptions = clarify?.status === "ok" ? clarify.data.clarify?.options : undefined;
            return (
              <article key={t.id} className="space-y-3">
                <div className="flex justify-end">
                  <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-zinc-900 px-4 py-2 text-[15px] text-white dark:bg-zinc-100 dark:text-zinc-900">
                    {turnText(t)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedId(t.id)}
                  aria-pressed={isSelected}
                  className={`grid w-full gap-4 rounded-2xl border p-4 text-left transition ${
                    modes.length > 1 ? "md:grid-cols-2" : ""
                  } ${
                    isSelected
                      ? "border-emerald-400 ring-2 ring-emerald-100 dark:border-emerald-700 dark:ring-emerald-950"
                      : "border-zinc-200 hover:border-zinc-300 dark:border-zinc-800 dark:hover:border-zinc-700"
                  }`}
                >
                  {modes.map((m) => (
                    <AnswerBlock key={m} mode={m} outcome={t.results[m]!} compact={modes.length > 1} />
                  ))}
                </button>
                {/* 回答カード自体がボタンなので、選択ボタンはカードの外（直下）に置く */}
                {clarifyOptions && (
                  <ClarifyChoices
                    options={clarifyOptions}
                    disabled={busy}
                    onSelect={(a) => send(t.question, { view: t.view, appliance: a })}
                  />
                )}
              </article>
            );
          })}
          <div ref={bottomRef} />
        </div>

        {/* ---- 入力欄 ---- */}
        <div className="space-y-3 border-t border-zinc-200 p-4 dark:border-zinc-800">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-zinc-500">サンプル質問</span>
            {(Object.keys(samples) as SampleCategory[]).map((cat) => (
              <button
                key={cat}
                type="button"
                disabled={busy}
                onClick={() => send(samples[cat])}
                title={samples[cat]}
                className={`rounded-full border px-3 py-1 text-xs transition disabled:opacity-50 ${CATEGORY_STYLE[cat]}`}
              >
                <b>{CATEGORY_LABEL[cat]}</b>
                <span className="ml-1.5 hidden text-zinc-500 sm:inline">{samples[cat].slice(0, 14)}…</span>
              </button>
            ))}
          </div>
          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <div
              role="radiogroup"
              aria-label="モード"
              className="flex shrink-0 rounded-lg bg-zinc-100 p-1 text-xs font-medium dark:bg-zinc-900"
            >
              {VIEW_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={view === o.value}
                  onClick={() => setView(o.value)}
                  className={`rounded-md px-3 py-1.5 transition ${
                    view === o.value
                      ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-white"
                      : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
            <div className="flex min-w-0 flex-1 gap-2">
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                maxLength={maxChars}
                placeholder="例：洗濯機にC02と表示されました"
                aria-label="質問"
                className="min-w-0 flex-1 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-[15px] outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 dark:border-zinc-700 dark:bg-zinc-900 dark:focus:ring-emerald-950"
              />
              <button
                type="submit"
                disabled={busy || !input.trim()}
                className="shrink-0 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-40"
              >
                送信
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* ---- メトリクスパネル ---- */}
      <aside className="h-fit rounded-2xl border border-zinc-200 bg-white p-4 sm:p-5 lg:sticky lg:top-6 dark:border-zinc-800 dark:bg-zinc-950">
        <MetricsPanel question={selected && turnText(selected)} results={selected?.results ?? {}} />
      </aside>
    </div>
  );
}
