"use client";

import type { AskManualResponse, AskMode } from "@/rag/pipeline";
import { APPLIANCE_LABEL } from "@/rag/types";
import { MODE_LABEL, ms, PRE_LABEL } from "./labels";

export type Outcome =
  | { status: "pending" }
  | { status: "ok"; data: AskManualResponse }
  /** errorId：問い合わせ用の ID（サーバー側の失敗のときだけ） */
  | { status: "error"; message: string; errorId?: string };

/** エラーの文言と、問い合わせ用の ID */
export function ErrorMessage({ message, errorId }: { message: string; errorId?: string }) {
  return (
    <div className="space-y-0.5">
      <p className="text-sm text-rose-600 dark:text-rose-400">{message}</p>
      {errorId && <p className="font-mono text-[11px] text-zinc-500 select-all">エラーID: {errorId}</p>}
    </div>
  );
}

type Step = {
  label: string;
  ms: number | null;
  state: "done" | "skipped" | "unused";
  note?: string;
  tone?: "ok" | "warn" | "danger";
};

function stepsOf(r: AskManualResponse): Step[] {
  const m = r.metrics;
  const skipped = new Set(m.skippedSteps);
  const gated = r.mode === "jev";
  const pre = r.debug.preGate;
  const post = r.debug.postGate;
  return [
    {
      label: "Jev 前段",
      ms: m.jevPreMs,
      state: gated ? "done" : "unused",
      note: pre ? `${PRE_LABEL[pre.decision]}${r.clarify ? "・聞き返し" : ""}` : gated ? "フォールバック" : undefined,
      tone:
        pre?.decision === "safety_emergency" ? "danger" : pre?.decision === "out_of_scope" || r.clarify ? "warn" : "ok",
    },
    { label: "検索", ms: m.searchMs, state: skipped.has("search") ? "skipped" : "done" },
    {
      label: "Jev 後段",
      ms: m.jevPostMs,
      state: !gated ? "unused" : skipped.has("post_gate") ? "skipped" : "done",
      note: post ? (post.sufficient ? "根拠あり" : "根拠なし") : undefined,
      tone: post && !post.sufficient ? "warn" : "ok",
    },
    { label: "LLM 生成", ms: m.llmMs, state: skipped.has("llm") ? "skipped" : "done" },
  ];
}

const TONE: Record<NonNullable<Step["tone"]>, string> = {
  ok: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  warn: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  danger: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
};

function StepRow({ step, scale, mode }: { step: Step; scale: number; mode: AskMode }) {
  const width = step.ms != null && scale > 0 ? Math.max(2, (step.ms / scale) * 100) : 0;
  return (
    <div className="grid grid-cols-[5.5rem_1fr_4.5rem] items-center gap-2 text-sm">
      <span className="text-zinc-600 dark:text-zinc-400">{step.label}</span>
      <div className="flex min-w-0 items-center gap-2">
        {step.state === "done" ? (
          <>
            <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
              <div
                className={`h-full rounded-full ${mode === "jev" ? "bg-emerald-500" : "bg-zinc-400 dark:bg-zinc-500"}`}
                style={{ width: `${width}%` }}
              />
            </div>
            {step.note && (
              <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${TONE[step.tone ?? "ok"]}`}>
                {step.note}
              </span>
            )}
          </>
        ) : step.state === "skipped" ? (
          <span className="rounded border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold tracking-wide text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
            SKIPPED
          </span>
        ) : (
          <span className="text-xs text-zinc-400 dark:text-zinc-600">使用しない</span>
        )}
      </div>
      <span className="text-right font-mono tabular-nums text-zinc-700 dark:text-zinc-300">
        {step.state === "done" ? ms(step.ms) : ""}
      </span>
    </div>
  );
}

function ModeMetrics({ mode, outcome, scale }: { mode: AskMode; outcome: Outcome; scale: number }) {
  return (
    <div className="space-y-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="flex items-center justify-between">
        <h3 className={`text-sm font-semibold ${mode === "jev" ? "text-emerald-700 dark:text-emerald-400" : ""}`}>
          {MODE_LABEL[mode]}
        </h3>
        {outcome.status === "ok" && (
          <span className="font-mono text-sm font-semibold tabular-nums">合計 {ms(outcome.data.metrics.totalMs)}</span>
        )}
      </div>

      {outcome.status === "pending" && <p className="animate-pulse text-sm text-zinc-500">処理中…</p>}
      {outcome.status === "error" && <ErrorMessage message={outcome.message} errorId={outcome.errorId} />}
      {outcome.status === "ok" && (
        <>
          <div className="space-y-2">
            {stepsOf(outcome.data).map((s) => (
              <StepRow key={s.label} step={s} scale={scale} mode={mode} />
            ))}
          </div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 border-t border-zinc-100 pt-3 text-xs dark:border-zinc-800">
            <dt className="text-zinc-500">LLM 入力トークン</dt>
            <dd className="text-right font-mono tabular-nums">
              {outcome.data.debug.llmInputTokens?.toLocaleString() ?? "0（LLM 不使用）"}
            </dd>
            <dt className="text-zinc-500">LLM に渡したチャンク</dt>
            <dd className="text-right font-mono tabular-nums">
              {outcome.data.debug.contextChunks} / {outcome.data.debug.retrievedCount} 件
            </dd>
            {outcome.data.clarify && (
              <>
                <dt className="text-zinc-500">対象の家電</dt>
                <dd className="text-right">特定できない（聞き返し）</dd>
              </>
            )}
            {outcome.data.debug.appliance && (
              <>
                <dt className="text-zinc-500">検索の絞り込み</dt>
                <dd className="text-right">{APPLIANCE_LABEL[outcome.data.debug.appliance]}のみ</dd>
              </>
            )}
            {outcome.data.debug.gate && (
              <>
                <dt className="text-zinc-500">ゲート</dt>
                <dd className="truncate text-right font-mono">{outcome.data.debug.gate}</dd>
              </>
            )}
          </dl>
          {(outcome.data.debug.preGate || outcome.data.debug.postGate) && (
            <div className="space-y-1 rounded-lg bg-zinc-50 p-2.5 text-xs leading-relaxed text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
              {outcome.data.debug.preGate && <p>前段: {outcome.data.debug.preGate.reason}</p>}
              {outcome.data.debug.postGate && <p>後段: {outcome.data.debug.postGate.reason}</p>}
            </div>
          )}
          {outcome.data.debug.fallbacks.length > 0 && (
            <p className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              {outcome.data.debug.fallbacks.some((f) => f.recovery === "keyword_safety")
                ? "⚠ 前段ゲートが応答しなかったため、キーワード判定で安全案内を返しました"
                : `⚠ ゲートが応答しなかったため通常 RAG にフォールバックしました（${outcome.data.debug.fallbacks.map((f) => f.stage).join(", ")}）`}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function Comparison({ std, jev }: { std: AskManualResponse; jev: AskManualResponse }) {
  const faster = std.metrics.totalMs - jev.metrics.totalMs;
  const stdTok = std.debug.llmInputTokens ?? 0;
  const jevTok = jev.debug.llmInputTokens ?? 0;
  const tokCut = stdTok > 0 ? Math.round((1 - jevTok / stdTok) * 100) : 0;
  return (
    <div className="rounded-xl bg-emerald-600 p-4 text-white dark:bg-emerald-700">
      <p className="text-xs opacity-80">Jev強化RAG の効果（この質問）</p>
      <p className="mt-1 text-lg font-semibold">
        {faster >= 0 ? `${ms(faster)} 速い` : `${ms(-faster)} 遅い`}
        <span className="mx-2 opacity-60">/</span>
        LLM 入力トークン {tokCut}% 削減
      </p>
      {jev.metrics.skippedSteps.length > 0 && (
        <p className="mt-1 text-xs opacity-90">スキップ: {jev.metrics.skippedSteps.join(" ・ ")}</p>
      )}
      {jev.clarify && (
        <p className="mt-1 text-xs opacity-90">
          Jev強化RAG は対象の家電を特定できないため、回答せずに聞き返しました（通常RAG は複数の家電の情報が混ざるおそれがあります）
        </p>
      )}
    </div>
  );
}

export function MetricsPanel({ question, results }: { question?: string; results: Partial<Record<AskMode, Outcome>> }) {
  const modes = (["standard", "jev"] as const).filter((m) => results[m]);
  const totals = modes.map((m) => {
    const o = results[m];
    return o?.status === "ok" ? o.data.metrics.totalMs : 0;
  });
  const scale = Math.max(1, ...totals);
  const std = results.standard;
  const jev = results.jev;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">処理の内訳</h2>
        {question ? (
          <p className="mt-1 line-clamp-2 text-sm font-medium">「{question}」</p>
        ) : (
          <p className="mt-1 text-sm text-zinc-500">質問を送ると、ステップごとの処理時間とスキップの有無がここに表示されます。</p>
        )}
      </div>
      {std?.status === "ok" && jev?.status === "ok" && <Comparison std={std.data} jev={jev.data} />}
      {modes.length === 1 && (
        <p className="text-xs text-zinc-500">「比較」モードで送ると、同じ質問を通常 RAG と並べて比べられます。</p>
      )}
      {modes.map((m) => (
        <ModeMetrics key={m} mode={m} outcome={results[m]!} scale={scale} />
      ))}
    </div>
  );
}
