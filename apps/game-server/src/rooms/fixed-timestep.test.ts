import { describe, expect, it } from "vitest";
import { createFixedTimestep } from "./fixed-timestep.ts";

describe("createFixedTimestep 固定时间步进", () => {
  it("默认步长 50ms（20 Tick/s，文档 6.3）", () => {
    const ts = createFixedTimestep();
    expect(ts.stepMs).toBe(50);
  });

  it("不足一个步长的累积不触发 tick", () => {
    const ts = createFixedTimestep();
    let ticks = 0;
    const n = ts.accumulate(49, () => (ticks += 1));
    expect(n).toBe(0);
    expect(ticks).toBe(0);
    expect(ts.accumulatedMs).toBe(49);
  });

  it("满一个步长触发一次 tick，并扣除步长", () => {
    const ts = createFixedTimestep();
    let ticks = 0;
    const n = ts.accumulate(150, () => (ticks += 1));
    expect(n).toBe(3);
    expect(ticks).toBe(3);
    expect(ts.accumulatedMs).toBe(0);
  });

  it("跨越多个 tick 时逐个回调", () => {
    const ts = createFixedTimestep();
    const executed: number[] = [];
    ts.accumulate(50, () => executed.push(1));
    ts.accumulate(100, () => executed.push(2));
    expect(executed).toEqual([1, 2, 2]);
  });

  it("超过最大追赶帧数的溢出被丢弃（文档 6.3 防无限追帧）", () => {
    const ts = createFixedTimestep({ maxCatchUpTicks: 3 });
    let ticks = 0;
    // 10 秒一次性涌入，只允许追 3 帧
    const n = ts.accumulate(10_000, () => (ticks += 1));
    expect(n).toBe(3);
    expect(ticks).toBe(3);
    // 溢出部分被丢弃，下次不会继续追
    expect(ts.accumulatedMs).toBe(0);
  });

  it("非法时间增量被忽略（NaN/负数，时钟回拨按 0 处理）", () => {
    const ts = createFixedTimestep();
    let ticks = 0;
    expect(ts.accumulate(NaN, () => (ticks += 1))).toBe(0);
    expect(ts.accumulate(-10, () => (ticks += 1))).toBe(0);
    expect(ticks).toBe(0);
    expect(ts.accumulatedMs).toBe(0);
  });

  it("reset 清空累积器", () => {
    const ts = createFixedTimestep();
    ts.accumulate(30, () => undefined);
    expect(ts.accumulatedMs).toBe(30);
    ts.reset();
    expect(ts.accumulatedMs).toBe(0);
  });

  it("非法配置抛错", () => {
    expect(() => createFixedTimestep({ stepMs: 0 })).toThrowError();
    expect(() => createFixedTimestep({ stepMs: NaN })).toThrowError();
    expect(() => createFixedTimestep({ maxCatchUpTicks: 0 })).toThrowError();
    expect(() => createFixedTimestep({ maxCatchUpTicks: 1.5 })).toThrowError();
  });
});
