import type { TypeSafeClient } from "@typesafe-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { JevDecisionGate } from "./jev";

type Probs<K extends string> = Record<K, number>;
type Scope = "safety_emergency" | "in_scope" | "out_of_scope";
type Appliance = "air_conditioner" | "microwave" | "washing_machine" | "unspecified";

const top = <K extends string>(p: Probs<K>) => (Object.entries(p) as [K, number][]).sort((a, b) => b[1] - a[1])[0]![0];

/** 前段の systemOne の応答だけを返す偽のクライアント（ネットワークは使わない） */
function gateWith(scope: Probs<Scope>, appliance: Probs<Appliance>) {
  const client = {
    systemOne: async () => ({
      model: "jev-test",
      answers: {
        scope: { type: "choice", choice: top(scope), confidence: 0.9, probabilities: scope },
        appliance: { type: "choice", choice: top(appliance), confidence: 0.9, probabilities: appliance },
      },
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
  } as unknown as TypeSafeClient;
  return new JevDecisionGate({ apiKey: "", model: "jev-test", client });
}

const inScope = { safety_emergency: 0, in_scope: 0.95, out_of_scope: 0.05 };

describe("JevDecisionGate.evaluatePreGate（家電の判定）", () => {
  it("Jev が家電を決められなくても、エラーコードで 1 つに決まればそれを使う", async () => {
    const r = await gateWith(inScope, { air_conditioner: 0.1, microwave: 0, washing_machine: 0, unspecified: 0.9 }).evaluatePreGate(
      "エラーコードU04の意味は？",
    );
    expect(r.appliance).toEqual({ value: "air_conditioner", confidence: 1 });
  });

  it("最上位の家電がしきい値未満なら unspecified。確信度は最上位の家電の確率", async () => {
    const r = await gateWith(inScope, { air_conditioner: 0.5, microwave: 0, washing_machine: 0.4, unspecified: 0.1 }).evaluatePreGate(
      "フィルターの掃除はどれくらいの頻度ですか",
    );
    expect(r.appliance).toEqual({ value: "unspecified", confidence: 0.5 });
  });

  it("しきい値以上ならその家電", async () => {
    const r = await gateWith(inScope, { air_conditioner: 0, microwave: 0, washing_machine: 0.9, unspecified: 0.1 }).evaluatePreGate(
      "洗濯槽のカビを落とすには？",
    );
    expect(r.appliance?.value).toBe("washing_machine");
  });

  it("対象外の確率が低いために対象内へ格上げした質問では、家電を判定しない（聞き返さない）", async () => {
    const r = await gateWith(
      { safety_emergency: 0, in_scope: 0.4, out_of_scope: 0.6 },
      { air_conditioner: 0, microwave: 0, washing_machine: 0, unspecified: 1 },
    ).evaluatePreGate("美味しいカレーの作り方");
    expect(r.decision).toBe("in_scope");
    expect(r.appliance).toBeUndefined();
  });
});

describe("JevDecisionGate（失敗の記録）", () => {
  const alertSpy = () => ({ recordSuccess: vi.fn(), recordFailure: vi.fn() });

  it("成功したら recordSuccess、失敗したら recordFailure を呼び、エラーはそのまま投げる", async () => {
    const error = Object.assign(new Error("HTTP 402"), { status: 402 });
    const systemOne = vi.fn().mockRejectedValueOnce(error);
    const alert = alertSpy();
    const gate = new JevDecisionGate({ apiKey: "", model: "jev-test", client: { systemOne } as unknown as TypeSafeClient, alert });

    await expect(gate.evaluatePreGate("質問")).rejects.toBe(error);
    expect(alert.recordFailure).toHaveBeenCalledWith(error);

    systemOne.mockResolvedValueOnce({
      model: "jev-test",
      answers: {
        scope: { type: "choice", choice: "in_scope", confidence: 0.9, probabilities: inScope },
        appliance: {
          type: "choice",
          choice: "air_conditioner",
          confidence: 0.9,
          probabilities: { air_conditioner: 0.9, microwave: 0, washing_machine: 0, unspecified: 0.1 },
        },
      },
      usage: { input_tokens: 1, output_tokens: 1 },
    });
    await gate.evaluatePreGate("エアコンの質問");
    expect(alert.recordSuccess).toHaveBeenCalledTimes(1);
  });
});
