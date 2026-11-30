/**
 * ベクトル検索の確認。
 *   pnpm search "エラーコードU04の意味は？"   … 上位 K 件を表示
 *   pnpm search --check                       … 代表的な質問で、期待したチャンクが上位 3 件に入るかを確認
 */
import "./_load-env";
import { chunkIdFromKey } from "@/data/manuals";
import { getPool } from "@/db/client";
import { searchManual } from "@/rag/retriever";

/** 質問 → 上位 3 件に入ってほしいチャンクのキー */
const CASES: Array<[question: string, expectedKey: string]> = [
  ["エアコンのフィルター掃除はどのくらいの頻度が必要ですか？", "ac-filter"],
  ["エラーコードU04の意味は？", "ac-error-codes"],
  ["エアコンをつけても部屋が冷えません", "ac-not-cooling"],
  ["エアコンから焦げ臭いにおいがします", "ac-smoke-smell"],
  ["電子レンジでアルミホイルは使えますか？", "mw-containers"],
  ["レンジの庫内の汚れが落ちません", "mw-interior-cleaning"],
  ["電子レンジにH98と表示されました", "mw-error-codes"],
  ["洗濯機の糸くずフィルターはいつ掃除すればいい？", "wm-lint-filter"],
  ["洗濯槽のカビを落とす方法は？", "wm-tub-clean"],
  ["洗濯機にC02と出て水が流れない", "wm-error-codes"],
  ["洗濯機の下から水が漏れています", "wm-water-leak"],
  ["ゆで卵をレンジで温め直してもいい？", "mw-forbidden-foods"],
];

function fmt(sim: number) {
  return sim.toFixed(3);
}

async function runOne(question: string) {
  const r = await searchManual(question);
  console.log(`\nQ: ${question}   (embed ${r.embedMs}ms + db ${r.dbMs}ms = ${r.searchMs}ms)`);
  r.chunks.forEach((c, i) => console.log(`  ${i + 1}. ${fmt(c.similarity)}  [${c.model}] ${c.sourceSection}`));
}

async function runCheck() {
  let pass = 0;
  for (const [question, key] of CASES) {
    const r = await searchManual(question);
    const expectedId = chunkIdFromKey(key);
    const rank = r.chunks.findIndex((c) => c.id === expectedId) + 1;
    const ok = rank >= 1 && rank <= 3;
    if (ok) pass++;
    const top = r.chunks[0];
    console.log(
      `${ok ? "✓" : "✗"} rank=${rank || "-"}  top=${fmt(top?.similarity ?? 0)} ${top?.sourceSection ?? ""}  ${r.searchMs}ms  « ${question} »`,
    );
  }
  console.log(`\n${pass}/${CASES.length} passed (expected chunk in top 3)`);
  if (pass !== CASES.length) process.exitCode = 1;
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--check") await runCheck();
  else if (args.length) await runOne(args.join(" "));
  else console.log('usage: pnpm search "<質問>" | pnpm search --check');
  await getPool().end();
}

main().catch(async (e) => {
  console.error(e);
  await getPool().end().catch(() => {});
  process.exit(1);
});
