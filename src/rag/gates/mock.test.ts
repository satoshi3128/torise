import { describe, expect, it } from "vitest";
import { EVAL_CASES, EXPECTED } from "@/data/eval-cases";
import type { RetrievedChunk } from "../types";
import { detectAppliance, detectApplianceByNameOrCode, detectSafetyEmergency, keyTerms, MockDecisionGate } from "./mock";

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

  it("機種を特定できない質問は appliance=unspecified、それ以外の対象内の質問は機種を特定する", async () => {
    for (const c of EVAL_CASES.filter((c) => c.category === "unspecified_appliance")) {
      expect((await gate.evaluatePreGate(c.question)).appliance?.value, c.question).toBe("unspecified");
    }
    for (const c of EVAL_CASES.filter((c) => c.category === "in_scope" || c.category === "not_documented")) {
      expect((await gate.evaluatePreGate(c.question)).appliance?.value, c.question).not.toBe("unspecified");
    }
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

describe("detectAppliance", () => {
  it.each([
    ["エアコンのフィルター掃除はどのくらいの頻度が必要ですか？", "air_conditioner"],
    ["冷房が効きません", "air_conditioner"],
    ["エラーコードU04の意味は？", "air_conditioner"],
    ["レンジで解凍するには？", "microwave"],
    ["Ｈ９８と表示された", "microwave"],
    ["糸くずフィルターの掃除", "washing_machine"],
    ["C02と表示されて水が流れません", "washing_machine"],
    ["SAMPLE-WM-2026 の槽洗浄コース", "washing_machine"],
  ] as const)("%s → %s", (q, expected) => {
    expect(detectAppliance(q)).toBe(expected);
  });

  it("家電を示す語が無ければ unspecified", () => {
    expect(detectAppliance("フィルターの掃除はどれくらいの頻度ですか")).toBe("unspecified");
    expect(detectAppliance("エラーが出たときはどうすればいいですか")).toBe("unspecified");
  });

  it("複数の家電に当てはまれば unspecified", () => {
    expect(detectAppliance("エアコンと洗濯機のお手入れの頻度は？")).toBe("unspecified");
    expect(detectAppliance("暖房と脱水を同時に使えますか")).toBe("unspecified");
  });

  it("製品名があれば、他の家電の語を含んでもその家電に決める", () => {
    expect(detectAppliance("エアコンの排水ホースから水が漏れる")).toBe("air_conditioner");
  });

  it("「オレンジ」のレンジは電子レンジとみなさない", () => {
    expect(detectAppliance("オレンジジュースのしみは洗濯で落ちますか")).toBe("washing_machine");
  });
});

describe("keyTerms", () => {
  it("一般的な家電名は除き、固有のカタカナ語とエラーコードを抜き出す", () => {
    expect(keyTerms("エアコンのエラーコードU04とスマホアプリ")).toEqual(["U04", "スマホアプリ"]);
    expect(keyTerms("Ｈ９８")).toEqual(["H98"]);
  });
});

describe("detectApplianceByNameOrCode", () => {
  it("製品名かエラーコードで 1 つに決まるときだけ返す", () => {
    expect(detectApplianceByNameOrCode("エラーコードU04の意味は？")).toBe("air_conditioner");
    expect(detectApplianceByNameOrCode("u04 と出た")).toBe("air_conditioner"); // 小文字も拾う
    expect(detectApplianceByNameOrCode("電子レンジで解凍")).toBe("microwave");
    expect(detectApplianceByNameOrCode("洗濯槽のカビ")).toBeUndefined(); // 家電の語だけでは確定しない
    expect(detectApplianceByNameOrCode("エアコンと洗濯機のお手入れ")).toBeUndefined();
  });
});
