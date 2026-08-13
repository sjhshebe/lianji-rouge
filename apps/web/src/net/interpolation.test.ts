import { describe, expect, it } from "vitest";
import { createRemoteInterpolator, type Snapshot } from "./interpolation.js";

const T0 = 10_000;

function snap(t: number, x: number, y: number): Snapshot {
  return { t: T0 + t, x, y };
}

describe("RemoteInterpolator 快照插值", () => {
  it("常规插值：按时间比例在两快照间取值", () => {
    const it = createRemoteInterpolator({ delayMs: 100 });
    it.push(snap(0, 0, 0));
    it.push(snap(50, 100, 0));
    // 渲染时间 = now - 100ms
    // now = T0+150 → renderTime = T0+50 → 正好在第二个快照
    expect(it.sample(T0 + 150)).toEqual({ x: 100, y: 0 });
    // now = T0+125 → renderTime = T0+25 → 两快照中点
    const mid = it.sample(T0 + 125);
    expect(mid.x).toBeCloseTo(50, 6);
    expect(mid.y).toBe(0);
  });

  it("乱序快照自动按时间排序", () => {
    const it = createRemoteInterpolator({ delayMs: 100 });
    it.push(snap(100, 100, 0));
    it.push(snap(0, 0, 0));
    it.push(snap(50, 50, 0));
    // renderTime = T0+25：位于 t=0(0,0) 与 t=50(50,0) 中点
    const p = it.sample(T0 + 125);
    expect(p.x).toBeCloseTo(25, 6);
  });

  it("数据不足时有限外推（≤ 200ms）", () => {
    const it = createRemoteInterpolator({ delayMs: 100, maxExtrapolationMs: 200 });
    it.push(snap(0, 0, 0));
    it.push(snap(50, 100, 0)); // 速度 = 2 px/ms
    // 渲染时间超前最新快照 150ms（在 200ms 限内）
    const now = T0 + 50 + 100 + 150;
    const p = it.sample(now);
    // 外推 = 100 + 2 * 150 = 400
    expect(p.x).toBeCloseTo(400, 6);
  });

  it("外推超过 200ms 上限被钳制", () => {
    const it = createRemoteInterpolator({ delayMs: 100, maxExtrapolationMs: 200 });
    it.push(snap(0, 0, 0));
    it.push(snap(50, 100, 0)); // 速度 2 px/ms
    // 渲染时间超前最新快照 1000ms（超限）
    const now = T0 + 50 + 100 + 1000;
    const p = it.sample(now);
    // 钳制在 200ms 外推：100 + 2*200 = 500
    expect(p.x).toBeCloseTo(500, 6);
  });

  it("单个快照时钳制在快照位置（不外推）", () => {
    const it = createRemoteInterpolator({ delayMs: 100 });
    it.push(snap(0, 42, 7));
    const p = it.sample(T0 + 500);
    expect(p).toEqual({ x: 42, y: 7 });
  });

  it("空缓冲返回原点", () => {
    const it = createRemoteInterpolator();
    expect(it.sample(T0)).toEqual({ x: 0, y: 0 });
  });

  it("非法快照被拒绝", () => {
    const it = createRemoteInterpolator();
    expect(it.push({ t: NaN, x: 1, y: 1 })).toBe(0);
    expect(it.push({ t: T0, x: Infinity, y: 1 })).toBe(0);
  });

  it("缓冲超限时丢弃最老快照", () => {
    const it = createRemoteInterpolator({ maxBufferSize: 4 });
    for (let i = 0; i < 10; i++) {
      it.push(snap(i * 50, i * 100, 0));
    }
    // 缓冲只保留最后 4 个
    const p = it.sample(T0 + 50 * 7 + 100);
    expect(p.x).toBeGreaterThanOrEqual(300); // 最老快照已被丢弃
  });

  it("reset 清空缓冲", () => {
    const it = createRemoteInterpolator({ delayMs: 100 });
    it.push(snap(0, 10, 20));
    it.reset();
    expect(it.sample(T0)).toEqual({ x: 0, y: 0 });
  });
});
