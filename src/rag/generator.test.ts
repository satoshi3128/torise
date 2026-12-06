import { describe, expect, it } from "vitest";
import { buildContext } from "./generator";
import type { RetrievedChunk } from "./types";

const chunk = (over: Partial<RetrievedChunk>): RetrievedChunk => ({
  id: "x",
  applianceType: "air_conditioner",
  model: "SAMPLE-AC-2026",
  category: "maintenance",
  sourceSection: "お手入れ（P.12）",
  content: "本文",
  similarity: 0.8,
  ...over,
});

describe("buildContext", () => {
  it("抜粋ごとに家電名・型番・セクションを属性に入れる（複数の家電の抜粋を区別できるように）", () => {
    const ctx = buildContext([
      chunk({ content: "エアフィルターは 2 週間に 1 回掃除してください。" }),
      chunk({
        applianceType: "washing_machine",
        model: "SAMPLE-WM-2026",
        sourceSection: "糸くずフィルター（P.20）",
        content: "洗濯のたびに掃除してください。",
      }),
    ]);
    expect(ctx).toBe(
      [
        '<manual appliance="エアコン" model="SAMPLE-AC-2026" section="お手入れ（P.12）">',
        "エアフィルターは 2 週間に 1 回掃除してください。",
        "</manual>",
        '<manual appliance="洗濯機" model="SAMPLE-WM-2026" section="糸くずフィルター（P.20）">',
        "洗濯のたびに掃除してください。",
        "</manual>",
      ].join("\n"),
    );
  });

  it("電子レンジの抜粋にも家電名が付く", () => {
    expect(buildContext([chunk({ applianceType: "microwave", model: "SAMPLE-MW-2026" })])).toContain('appliance="電子レンジ"');
  });
});
