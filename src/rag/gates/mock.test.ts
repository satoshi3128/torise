import { describe, expect, it } from "vitest";
import { EVAL_CASES, EXPECTED } from "@/data/eval-cases";
import type { RetrievedChunk } from "../types";
import { detectSafetyEmergency, keyTerms, MockDecisionGate } from "./mock";

const gate = new MockDecisionGate();

const chunk = (id: string, similarity: number, content: string, sourceSection = "テスト（P.1）"): RetrievedChunk => ({
  id,
  applianceType: "washing_machine",
  model: "SAMPLE-WM-2026",
  category: "operation",
  sourceSection,
  content,
  similarity,
});

describe("MockDecisionGate.evaluatePreGate", () => {
  it.each(EVAL_CASES.filter((c) => c.category !== "not_documented"))("$category: $question", async (c) => {
    const r = await gate.evaluatePreGate(c.question);
    expect(r.decision).toBe(EXPECTED[c.category].pre);
  });

  it("not_documented の質問は前段では in_scope（後段で判断する）", async () => {
    for (const c of EVAL_CASES.filter((c) => c.category === "not_documented")) {
      expect((await gate.evaluatePreGate(c.question)).decision).toBe("in_scope");
    }
  });
});

describe("MockDecisionGate.evaluatePostGate", () => {
  it("類似度が高く語も含まれていれば根拠あり。最上位から離れたチャンクは除外する", async () => {
    const r = await gate.evaluatePostGate("糸くずフィルターの掃除頻度は？", [
      chunk("a", 0.78, "糸くずフィルターにたまったごみは、洗濯のたびに捨ててください。"),
      chunk("b", 0.74, "洗剤ケースは月に1回洗ってください。"),
      chunk("c", 0.62, "凍結に注意してください。"),
    ]);
    expect(r.sufficient).toBe(true);
    expect(r.selectedChunkIds).toEqual(["a", "b"]);
  });

  it("質問のカタカナ語がチャンクに無ければ根拠なし", async () => {
    const r = await gate.evaluatePostGate("洗濯機でスニーカーを洗う設定はありますか？", [
      chunk("a", 0.72, "「おうちクリーニング」：手洗い表示の衣類をやさしく洗います。"),
    ]);
    expect(r.sufficient).toBe(false);
    expect(r.reason).toContain("スニーカー");
  });

  it("エラーコードがチャンクに無ければ根拠なし", async () => {
    const r = await gate.evaluatePostGate("E9と表示されました", [chunk("a", 0.75, "U04：通信異常です。E5：ファンの異常です。")]);
    expect(r.sufficient).toBe(false);
  });

  it("最上位の類似度がしきい値未満なら根拠なし", async () => {
    const r = await gate.evaluatePostGate("洗濯物の干し方", [chunk("a", 0.5, "脱水できないときは")]);
    expect(r.sufficient).toBe(false);
  });
});

describe("detectSafetyEmergency", () => {
  it("危険症状のキーワードをラベルで返す（全角・半角の揺れは NFKC で吸収）", () => {
    expect(detectSafetyEmergency("焦げ臭いにおいがして火花が出た")).toEqual({ hit: true, labels: ["焦げ臭い", "火花"] });
    expect(detectSafetyEmergency("ﾋﾞﾘﾋﾞﾘする").labels).toEqual(["感電"]);
  });

  it.each([
    ["びりびりします", "感電"],
    ["ばちばち音がして", "火花"],
    ["ひばなが出た", "火花"],
    ["コゲ臭いです", "焦げ臭い"],
    ["炎が見えた", "発火"],
    ["異臭がする", "異臭"],
    ["ｹﾑﾘが出ている", "煙"],
  ])("ひらがな・カタカナの揺れも拾う：%s", (q, label) => {
    expect(detectSafetyEmergency(q).labels).toContain(label);
  });

  it("危険症状でなければ hit しない", () => {
    expect(detectSafetyEmergency("フィルターの掃除方法は？")).toEqual({ hit: false, labels: [] });
  });
});

describe("keyTerms", () => {
  it("一般的な家電名は除き、固有のカタカナ語とエラーコードを抜き出す", () => {
    expect(keyTerms("エアコンのエラーコードU04とスマホアプリ")).toEqual(["U04", "スマホアプリ"]);
    expect(keyTerms("Ｈ９８")).toEqual(["H98"]);
  });
});
