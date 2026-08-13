import { describe, expect, it } from "vitest";
import { BACKOFF_DELAYS_MS, nextBackoffDelay } from "./reconnect-backoff.js";

describe("退避重连延迟（M1-08）", () => {
  it("退避序列为 0.5/1/2/4/5 秒", () => {
    expect(BACKOFF_DELAYS_MS).toEqual([500, 1000, 2000, 4000, 5000]);
  });

  it("注入 random=0.5 时无抖动，返回基准值（确定性）", () => {
    const opts = { random: () => 0.5 };
    expect(nextBackoffDelay(0, opts)).toBe(500);
    expect(nextBackoffDelay(1, opts)).toBe(1000);
    expect(nextBackoffDelay(2, opts)).toBe(2000);
    expect(nextBackoffDelay(3, opts)).toBe(4000);
    expect(nextBackoffDelay(4, opts)).toBe(5000);
  });

  it("序列耗尽后保持最后值（5 秒）", () => {
    const opts = { random: () => 0.5 };
    expect(nextBackoffDelay(5, opts)).toBe(5000);
    expect(nextBackoffDelay(10, opts)).toBe(5000);
  });

  it("抖动落在 ±20% 区间内", () => {
    // random=0 → 抖动 -20%；random=1 → 抖动 +20%
    const min = nextBackoffDelay(0, { random: () => 0 });
    const max = nextBackoffDelay(0, { random: () => 1 });
    expect(min).toBeCloseTo(400, 5);
    expect(max).toBeCloseTo(600, 5);
  });

  it("attempt 为负时按 0 处理", () => {
    expect(nextBackoffDelay(-1, { random: () => 0.5 })).toBe(500);
  });

  it("始终返回非负整数", () => {
    for (let i = 0; i < 20; i++) {
      const v = nextBackoffDelay(i);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
    }
  });

  it("自定义序列与抖动比例生效", () => {
    const opts = { delays: [100, 200], jitterRatio: 0, random: () => 0.5 };
    expect(nextBackoffDelay(0, opts)).toBe(100);
    expect(nextBackoffDelay(1, opts)).toBe(200);
    expect(nextBackoffDelay(2, opts)).toBe(200); // 保持最后值
  });
});
