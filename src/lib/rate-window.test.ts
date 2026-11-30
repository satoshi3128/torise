import { describe, expect, it } from "vitest";
import { decide, GLOBAL_KEY, isExpired, type LimitRules, type LogStore, type RequestLog } from "./rate-window";

const rules: LimitRules = { ip: { limit: 3, periodMs: 60_000 }, global: { limit: 5, periodMs: 60_000 } };

function memoryStore(): LogStore & { data: Map<string, RequestLog> } {
  const data = new Map<string, RequestLog>();
  return { data, get: (k) => data.get(k), set: (k, v) => void data.set(k, v) };
}

describe("decide（スライディングウィンドウ）", () => {
  it("IP ごとの上限を超えたら拒否し、再試行までの秒数を返す", () => {
    const s = memoryStore();
    const t0 = 1_000_000;
    expect([0, 1, 2].map((i) => decide(s, "ip:a", rules, t0 + i * 1000).ok)).toEqual([true, true, true]);
    const r = decide(s, "ip:a", rules, t0 + 10_000);
    expect(r).toEqual({ ok: false, scope: "ip", retryAfterSec: 50 });
  });

  it("全体の上限は、別の IP からのリクエストを合算して判定する", () => {
    const s = memoryStore();
    const t0 = 2_000_000;
    for (let i = 0; i < 5; i++) expect(decide(s, `ip:${i}`, rules, t0 + i).ok).toBe(true);
    expect(decide(s, "ip:new", rules, t0 + 10)).toMatchObject({ ok: false, scope: "global" });
  });

  it("ウィンドウの境目に集中して送っても、上限の 2 倍は通らない（固定ウィンドウとの違い）", () => {
    const s = memoryStore();
    const t0 = 3_000_000;
    for (let i = 0; i < 3; i++) decide(s, "ip:a", rules, t0 + 59_000 + i); // 1 分の終わり際に 3 回
    expect(decide(s, "ip:a", rules, t0 + 60_500).ok).toBe(false); // 次の分の頭でもまだ通らない
    expect(decide(s, "ip:a", rules, t0 + 119_001).ok).toBe(true); // 最初の記録から 60 秒経てば通る
  });

  it("拒否したリクエストは数えない", () => {
    const s = memoryStore();
    const t0 = 4_000_000;
    for (let i = 0; i < 3; i++) decide(s, "ip:a", rules, t0 + i);
    for (let i = 0; i < 10; i++) decide(s, "ip:a", rules, t0 + 1000 + i);
    expect(s.data.get("ip:a")).toHaveLength(3);
    expect(s.data.get(GLOBAL_KEY)).toHaveLength(3);
  });
});

describe("isExpired", () => {
  it("ウィンドウ内の記録が無ければ期限切れ", () => {
    expect(isExpired([1000], 70_000, 60_000)).toBe(true);
    expect(isExpired([20_000], 70_000, 60_000)).toBe(false);
    expect(isExpired(undefined, 0, 60_000)).toBe(true);
  });
});
