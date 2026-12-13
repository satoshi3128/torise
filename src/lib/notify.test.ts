import { describe, expect, it } from "vitest";
import { createThrottle } from "./notify";

describe("createThrottle", () => {
  it("一度許したら、cooldownMs のあいだは許さない", () => {
    let t = 0;
    const allow = createThrottle(1000, () => t);
    expect(allow()).toBe(true);
    t = 999;
    expect(allow()).toBe(false);
    t = 1000;
    expect(allow()).toBe(true);
  });
});
