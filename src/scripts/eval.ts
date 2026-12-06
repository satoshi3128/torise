/**
 * 5 カテゴリの質問を通常 RAG と Jev 強化 RAG で実行し、挙動・レイテンシ・コストを比べる。
 *   pnpm eval [--gate mock|jev] [--runs N] [--rpm 12] [--category in_scope,...] [--out docs/eval-result.md]
 * 無料枠の LLM を消費するので、--runs の既定は 1。
 * Gemini 無料枠の生成には 1 分あたりの上限がある（gemini-3.5-flash-lite は 15 RPM、実測）。
 * そのため LLM を呼んだ質問の次は間隔を空ける（--rpm）。待ち時間は計測値には含まれない。
 */
import "./_load-env";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { EVAL_CASES, EXPECTED, type EvalCase, type EvalCategory } from "@/data/eval-cases";
import { getPool } from "@/db/client";
import { getEnv } from "@/env";
import { createGate } from "@/rag/gates";
import { generateAnswer } from "@/rag/generator";
import { askManual, type AskManualResponse, type AskMode } from "@/rag/pipeline";
import { searchManual } from "@/rag/retriever";
import { isNotFoundAnswer } from "@/rag/templates";
import { citedAppliances, isGateLlmMismatch } from "./eval-metrics";

type Row = { c: EvalCase; mode: AskMode; run: number; res?: AskManualResponse; error?: string; gateOk?: boolean };

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

function gateCorrect(c: EvalCase, res: AskManualResponse): boolean {
  const exp = EXPECTED[c.category];
  // 前段ゲート（Jev）が失敗した回は、キーワード判定で安全案内を返せた場合でも Jev の正解には数えない
  if (res.debug.fallbacks.some((f) => f.stage === "pre_gate")) return false;
  const pre = res.debug.preGate?.decision ?? "in_scope";
  if (pre !== exp.pre) return false;
  // 機種を特定できない質問は聞き返すのが正解。それ以外の対象内の質問で聞き返すのは不正解（不要な聞き返し）
  if (exp.clarify) return Boolean(res.clarify);
  if (res.clarify) return false;
  if (exp.sufficient === undefined) return true;
  return (res.debug.postGate?.sufficient ?? true) === exp.sufficient;
}

const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const ms = (n: number | null | undefined) => (n == null || Number.isNaN(n) ? "—" : `${Math.round(n)}ms`);

function summarize(rows: Row[]) {
  const ok = rows.filter((r) => r.res);
  const res = ok.map((r) => r.res!);
  return {
    n: rows.length,
    errors: rows.length - ok.length,
    avgTotal: avg(res.map((r) => r.metrics.totalMs)),
    medTotal: median(res.map((r) => r.metrics.totalMs)),
    llmCalls: res.filter((r) => r.metrics.llmMs != null).length,
    searchCalls: res.filter((r) => r.metrics.searchMs != null).length,
    inputTokens: res.reduce((s, r) => s + (r.debug.llmInputTokens ?? 0), 0),
    contextChunks: res.reduce((s, r) => s + r.debug.contextChunks, 0),
    notFound: res.filter((r) => isNotFoundAnswer(r.answer)).length,
    gateOk: rows.filter((r) => r.gateOk).length,
    mismatch: res.filter(isGateLlmMismatch).length,
    clarify: res.filter((r) => r.clarify).length,
    /** 聞き返す必要のない質問で聞き返した回数 */
    unnecessaryClarify: rows.filter((r) => r.res?.clarify && !EXPECTED[r.c.category].clarify).length,
    fallbacks: res.reduce((s, r) => s + r.debug.fallbacks.length, 0),
    keywordSafety: res.reduce((s, r) => s + r.debug.fallbacks.filter((f) => f.recovery === "keyword_safety").length, 0),
  };
}

function stepCell(v: number | null, skipped: boolean) {
  return skipped ? "SKIPPED" : ms(v);
}

async function main() {
  const env = getEnv();
  const gateImpl = (arg("--gate") ?? env.GATE_IMPL) as "mock" | "jev";
  const runs = Number(arg("--runs") ?? 1);
  const interval = Math.ceil(60_000 / Number(arg("--rpm") ?? 12));
  const categories = arg("--category")?.split(",") as EvalCategory[] | undefined;
  const out = arg("--out") ?? `docs/eval-result-${gateImpl}.md`;
  const cases = EVAL_CASES.filter((c) => !categories || categories.includes(c.category));

  const deps = { gate: createGate(gateImpl), search: searchManual, generate: generateAnswer };
  console.log(`gate=${deps.gate.name} llm=${env.LLM_MODEL} embedding=${env.EMBEDDING_MODEL} cases=${cases.length} runs=${runs} interval=${interval}ms\n`);

  const rows: Row[] = [];
  let lastLlmAt = 0;
  for (let run = 1; run <= runs; run++) {
    for (const c of cases) {
      for (const mode of ["standard", "jev"] as const) {
        const row: Row = { c, mode, run };
        // 前回 LLM を呼んでから interval だけ空ける（ゲートで LLM を飛ばした回のあとは待たない）
        const wait = lastLlmAt + interval - Date.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        try {
          row.res = await askManual(c.question, { mode }, deps);
          if (row.res.metrics.llmMs != null) lastLlmAt = Date.now();
          if (mode === "jev") row.gateOk = gateCorrect(c, row.res);
        } catch (e) {
          row.error = e instanceof Error ? e.message : String(e);
        }
        rows.push(row);
        const m = row.res?.metrics;
        const flag = mode === "jev" ? (row.gateOk ? "✓" : "✗") : " ";
        const mismatch = row.res && isGateLlmMismatch(row.res) ? "  ⚠ ゲートと LLM の不一致" : "";
        console.log(
          `${flag} [${c.category.padEnd(21)}] ${mode.padEnd(8)} ${row.error ? `ERROR ${row.error}` : `${ms(m?.totalMs).padStart(7)} skip=[${m?.skippedSteps.join(",")}]`}  « ${c.question} »${mismatch}`,
        );
      }
    }
  }

  // ---- Markdown レポート ----
  const lines: string[] = [];
  lines.push(`# 評価結果：通常 RAG vs Jev 強化 RAG`, "");
  lines.push(
    `- 実行日時: ${new Date().toISOString()}`,
    `- ゲート: \`${deps.gate.name}\` / LLM: \`${env.LLM_MODEL}\` / Embedding: \`${env.EMBEDDING_MODEL}\`（${env.EMBEDDING_DIM}d）`,
    `- 質問: ${cases.length} 問 × ${runs} 回（各モード）`,
    "",
  );

  lines.push("## サマリー（カテゴリ別）", "");
  lines.push("| カテゴリ | モード | 平均合計 | 中央値 | LLM 呼び出し | 検索 | LLM 入力トークン計 | 「記載なし」回答 | 聞き返し | ゲート判定の正解 | ゲートと LLM の不一致 |");
  lines.push("| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  const cats = [...new Set(cases.map((c) => c.category))];
  for (const cat of [...cats, "all" as const]) {
    for (const mode of ["standard", "jev"] as const) {
      const s = summarize(rows.filter((r) => r.mode === mode && (cat === "all" || r.c.category === cat)));
      lines.push(
        `| ${cat === "all" ? "**全体**" : cat} | ${mode} | ${ms(s.avgTotal)} | ${ms(s.medTotal)} | ${s.llmCalls}/${s.n} | ${s.searchCalls}/${s.n} | ${s.inputTokens} | ${s.notFound} | ${s.clarify} | ${mode === "jev" ? `${s.gateOk}/${s.n}` : "—"} | ${mode === "jev" ? s.mismatch : "—"} |`,
      );
    }
  }
  const sStd = summarize(rows.filter((r) => r.mode === "standard"));
  const sJev = summarize(rows.filter((r) => r.mode === "jev"));
  lines.push(
    "",
    `- **LLM 呼び出し**: ${sStd.llmCalls} → ${sJev.llmCalls}（${sStd.llmCalls ? Math.round((1 - sJev.llmCalls / sStd.llmCalls) * 100) : 0}% 削減）`,
    `- **LLM 入力トークン**: ${sStd.inputTokens} → ${sJev.inputTokens}（${sStd.inputTokens ? Math.round((1 - sJev.inputTokens / sStd.inputTokens) * 100) : 0}% 削減）`,
    `- **平均レイテンシ**: ${ms(sStd.avgTotal)} → ${ms(sJev.avgTotal)}`,
    `- **不要な聞き返し**（機種が分かる質問で聞き返した回数）: ${sJev.unnecessaryClarify} 件`,
    `- **エラー / フォールバック**: standard ${sStd.errors} 件 / jev ${sJev.errors} 件（ゲートのフォールバック ${sJev.fallbacks} 回、うちキーワードで安全案内 ${sJev.keywordSafety} 回）`,
    `- **ゲートと LLM の不一致**: ${sJev.mismatch} 件（後段ゲートは「根拠あり」と判定したのに、LLM が「記載なし」と答えた）`,
    "",
  );

  lines.push("## 明細（Jev モード）", "");
  lines.push("| | カテゴリ | 質問 | 前段 | 検索 | 後段 | LLM | 合計 | 判定と理由 |");
  lines.push("| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- |");
  for (const r of rows.filter((r) => r.mode === "jev" && r.run === 1)) {
    if (!r.res) {
      lines.push(`| ✗ | ${r.c.category} | ${r.c.question} | | | | | | ERROR: ${r.error} |`);
      continue;
    }
    const m = r.res.metrics;
    const sk = new Set(m.skippedSteps);
    const pre = r.res.debug.preGate;
    const post = r.res.debug.postGate;
    const cited = r.c.category === "unspecified_appliance" && `引用元=${citedAppliances(r.res).join("・") || "なし"}`;
    const mismatch = isGateLlmMismatch(r.res) && "⚠ ゲートと LLM の不一致（LLM は記載なしと回答）";
    const why = [
      pre && `前段=${pre.decision}（${pre.reason}）`,
      r.res.clarify && "聞き返し",
      r.res.debug.appliance && `絞り込み=${r.res.debug.appliance}`,
      post && `後段=${post.sufficient ? "根拠あり" : "根拠なし"}（${post.reason}）`,
      cited,
      mismatch,
    ]
      .filter(Boolean)
      .join("<br>");
    lines.push(
      `| ${r.gateOk ? "✓" : "✗"} | ${r.c.category} | ${r.c.question} | ${ms(m.jevPreMs)} | ${stepCell(m.searchMs, sk.has("search"))} | ${stepCell(m.jevPostMs, sk.has("post_gate"))} | ${stepCell(m.llmMs, sk.has("llm"))} | ${ms(m.totalMs)} | ${why.replace(/\|/g, "/")} |`,
    );
  }

  lines.push("", "## 回答の比較（not_documented / unspecified_appliance / 1 回目）", "");
  for (const c of cases.filter((c) => c.category === "not_documented" || c.category === "unspecified_appliance")) {
    const std = rows.find((r) => r.c === c && r.mode === "standard" && r.run === 1)?.res?.answer ?? "(error)";
    const jev = rows.find((r) => r.c === c && r.mode === "jev" && r.run === 1)?.res?.answer ?? "(error)";
    lines.push(`### ${c.question}`, "", `- **standard**: ${std.replace(/\n/g, " ")}`, `- **jev**: ${jev.replace(/\n/g, " ")}`, "");
  }

  // 機種を言わない質問：複数の家電の抜粋が混ざっていないか、回答が家電名を明記しているかを見る（issue #8）
  const unspecified = cases.filter((c) => c.category === "unspecified_appliance");
  if (unspecified.length) {
    lines.push("## 回答の比較（unspecified_appliance / 1 回目）", "");
    for (const c of unspecified) {
      lines.push(`### ${c.question}`, "");
      for (const mode of ["standard", "jev"] as const) {
        const res = rows.find((r) => r.c === c && r.mode === mode && r.run === 1)?.res;
        const cited = res ? `（引用元: ${citedAppliances(res).join("・") || "なし"}）` : "";
        lines.push(`- **${mode}**${cited}: ${(res?.answer ?? "(error)").replace(/\n/g, " ")}`);
      }
      lines.push("");
    }
  }

  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, lines.join("\n") + "\n", "utf8");
  console.log(`\nLLM calls ${sStd.llmCalls} → ${sJev.llmCalls}, input tokens ${sStd.inputTokens} → ${sJev.inputTokens}, avg ${ms(sStd.avgTotal)} → ${ms(sJev.avgTotal)}`);
  console.log(`gate accuracy ${sJev.gateOk}/${sJev.n}, gate/LLM mismatch ${sJev.mismatch}  →  report: ${out}`);
  await getPool().end();
}

main().catch(async (e) => {
  console.error(e);
  await getPool().end().catch(() => {});
  process.exit(1);
});
