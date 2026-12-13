import { describe, expect, it, vi } from "vitest";
import { classifyDbError, createDbBreaker, DbUnavailableError, describeDbError } from "./availability";

const err = (message: string, code?: string) => Object.assign(new Error(message), code ? { code } : {});

describe("classifyDbError", () => {
  it.each([
    [err("connect ECONNREFUSED 127.0.0.1:54322", "ECONNREFUSED"), "permanent"],
    [err("password authentication failed for user \"x\"", "28P01"), "permanent"],
    [err("Tenant or user not found", "XX000"), "permanent"],
    [err("database \"x\" does not exist", "3D000"), "permanent"],
    [err("Connection terminated due to connection timeout"), "timeout"],
    [err("read ETIMEDOUT", "ETIMEDOUT"), "timeout"],
    [err("Connection terminated unexpectedly"), "transient"],
    [err("read ECONNRESET", "ECONNRESET"), "transient"],
    [err("sorry, too many clients already", "53300"), "transient"],
    [err("terminating connection due to administrator command", "57P01"), "transient"],
    [err("column \"x\" does not exist", "42703"), "query"],
  ])("%s → %s", (e, kind) => {
    expect(classifyDbError(e)).toBe(kind);
  });
  it("drizzle が包んだエラーは、cause の元のエラーで判定する", () => {
    const wrapped = new Error("Failed query: select ...", { cause: err("connect ECONNREFUSED 127.0.0.1:54322", "ECONNREFUSED") });
    expect(classifyDbError(wrapped)).toBe("permanent");
    expect(describeDbError(wrapped)).toBe("ECONNREFUSED: connect ECONNREFUSED 127.0.0.1:54322");
  });
});

function setup() {
  let t = 0;
  const breaker = createDbBreaker({
    failureThreshold: 3,
    openMs: 60_000,
    retryDelayMs: 300,
    now: () => t,
    sleep: async () => {},
  });
  return { breaker, advance: (ms: number) => (t += ms) };
}

const stateOf = async (p: Promise<unknown>) => {
  const e = await p.catch((x: unknown) => x);
  expect(e).toBeInstanceOf(DbUnavailableError);
  return (e as DbUnavailableError).state;
};

describe("createDbBreaker", () => {
  it("成功すればそのまま値を返す", async () => {
    const { breaker } = setup();
    await expect(breaker.run(async () => 42)).resolves.toBe(42);
  });

  it("接続が切れたときは 1 回だけやり直し、通れば利用者には見せない", async () => {
    const { breaker } = setup();
    const fn = vi.fn().mockRejectedValueOnce(err("Connection terminated unexpectedly")).mockResolvedValueOnce("ok");
    await expect(breaker.run(fn)).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
    expect(breaker.snapshot().consecutiveFailures).toBe(0);
  });

  it("タイムアウトはやり直さない（すでに待たせているため）", async () => {
    const { breaker } = setup();
    const fn = vi.fn().mockRejectedValue(err("timeout expired"));
    expect(await stateOf(breaker.run(fn))).toBe("temporary");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("連続で失敗したら「継続中」になり、open のあいだは DB に問い合わせない", async () => {
    const { breaker } = setup();
    const fn = vi.fn().mockRejectedValue(err("timeout expired"));
    expect(await stateOf(breaker.run(fn))).toBe("temporary");
    expect(await stateOf(breaker.run(fn))).toBe("temporary");
    expect(await stateOf(breaker.run(fn))).toBe("ongoing");
    expect(fn).toHaveBeenCalledTimes(3);

    expect(await stateOf(breaker.run(fn))).toBe("ongoing");
    expect(fn).toHaveBeenCalledTimes(3);
    expect(() => breaker.assertNotOpen()).toThrow(DbUnavailableError);
  });

  it("待っても直らない種類のエラーは、1 回目から「継続中」", async () => {
    const { breaker } = setup();
    const fn = vi.fn().mockRejectedValue(err("connect ECONNREFUSED", "ECONNREFUSED"));
    expect(await stateOf(breaker.run(fn))).toBe("ongoing");
    expect(fn).toHaveBeenCalledTimes(1);
    expect(breaker.snapshot().open).toBe(true);
  });

  it("open の時間が過ぎたら 1 回試し、通れば元に戻る。失敗すればまた open になる", async () => {
    const { breaker, advance } = setup();
    await stateOf(breaker.run(() => Promise.reject(err("x", "ECONNREFUSED"))));

    advance(60_000);
    expect(await stateOf(breaker.run(() => Promise.reject(err("timeout"))))).toBe("ongoing");
    expect(breaker.snapshot().open).toBe(true);

    advance(60_000);
    await expect(breaker.run(async () => "ok")).resolves.toBe("ok");
    expect(breaker.snapshot()).toEqual({ consecutiveFailures: 0, open: false });
  });

  it("SQL の誤りは可用性の問題ではないので、元のエラーを投げてブレーカーに数えない", async () => {
    const { breaker } = setup();
    const e = err("syntax error", "42601");
    await expect(breaker.run(() => Promise.reject(e))).rejects.toBe(e);
    expect(breaker.snapshot().consecutiveFailures).toBe(0);
  });
});
