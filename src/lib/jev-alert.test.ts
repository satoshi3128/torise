import { describe, expect, it, vi } from "vitest";
import { createJevAlert, isAccountSideJevError } from "./jev-alert";

const apiError = (status: number, requestId = "req_123") => Object.assign(new Error(`HTTP ${status}`), { status, requestId });

describe("isAccountSideJevError", () => {
  it.each([401, 402, 403, 400, 404, 422])("HTTP %i は数える（待っても直らない）", (status) => {
    expect(isAccountSideJevError(apiError(status))).toBe(true);
  });
  it.each([408, 429, 500, 529])("HTTP %i は数えない（混雑や一時的な障害）", (status) => {
    expect(isAccountSideJevError(apiError(status))).toBe(false);
  });
  it("タイムアウトや接続エラー（status が無い）は数えない", () => {
    expect(isAccountSideJevError(new Error("Request timed out after 1500ms"))).toBe(false);
  });
});

function setup() {
  let t = 0;
  const send = vi.fn();
  const alert = createJevAlert({ consecutiveFailures: 3, cooldownMs: 6 * 60 * 60 * 1000, send, now: () => t });
  return { alert, send, advance: (ms: number) => (t += ms) };
}

describe("createJevAlert", () => {
  it("3 回続いたら、ステータスとリクエスト ID を添えて 1 回だけ通知する", () => {
    const { alert, send } = setup();
    alert.recordFailure(apiError(402));
    alert.recordFailure(apiError(402));
    expect(send).not.toHaveBeenCalled();
    alert.recordFailure(apiError(402));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toContain("HTTP 402、request_id: req_123");
    expect(send.mock.calls[0]![0]).toContain("残高");
  });

  it("あいだに成功があれば数え直す", () => {
    const { alert, send } = setup();
    alert.recordFailure(apiError(401));
    alert.recordFailure(apiError(401));
    alert.recordSuccess();
    alert.recordFailure(apiError(401));
    alert.recordFailure(apiError(401));
    expect(send).not.toHaveBeenCalled();
  });

  it("混雑やタイムアウトは、数えも数え直しもしない", () => {
    const { alert, send } = setup();
    alert.recordFailure(apiError(401));
    alert.recordFailure(apiError(429));
    alert.recordFailure(new Error("timeout"));
    alert.recordFailure(apiError(401));
    expect(send).not.toHaveBeenCalled();
    alert.recordFailure(apiError(401));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("一度通知したら 6 時間は通知しない。過ぎて、まだ続いていればもう一度通知する", () => {
    const { alert, send, advance } = setup();
    for (let i = 0; i < 3; i++) alert.recordFailure(apiError(402));
    advance(60 * 60 * 1000);
    alert.recordFailure(apiError(402));
    expect(send).toHaveBeenCalledTimes(1);
    advance(5 * 60 * 60 * 1000);
    alert.recordFailure(apiError(402));
    expect(send).toHaveBeenCalledTimes(2);
  });
});
