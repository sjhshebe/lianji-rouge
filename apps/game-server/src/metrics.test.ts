/**
 * 运行指标测试（M4-02，文档 12.2 监控项）。
 * 验证：Tick p95/平均、结算失败率、房间阶段计数、事件循环采样、快照形状、无效输入忽略。
 */
import { describe, expect, it } from "vitest";
import { createMetricsRegistry, percentile } from "./metrics.js";

describe("percentile", () => {
  it("空数组返回 0", () => {
    expect(percentile([], 95)).toBe(0);
  });

  it("p95 取升序数组 95% 位置", () => {
    const sorted = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
    // ceil(0.95*20)-1 = 19-1 = 18 → 元素 19
    expect(percentile(sorted, 95)).toBe(19);
  });
});

describe("createMetricsRegistry（M4-02）", () => {
  it("初始快照为零值（未采集时）", () => {
    const m = createMetricsRegistry();
    const s = m.snapshot();
    expect(s.tick.samples).toBe(0);
    expect(s.tick.p95Ms).toBe(0);
    expect(s.clients).toBe(0);
    expect(s.rooms.IN_GAME).toBe(0);
    expect(s.settlement.failureRatePct).toBe(0);
    expect(s.memory.rssMb).toBeGreaterThan(0);
  });

  it("recordTickMs 计算平均与 p95", () => {
    const m = createMetricsRegistry();
    // 100 个 1ms + 1 个 50ms（异常慢帧）
    for (let i = 0; i < 100; i += 1) {
      m.recordTickMs(1);
    }
    m.recordTickMs(50);
    const s = m.snapshot();
    expect(s.tick.samples).toBe(101);
    expect(s.tick.p95Ms).toBe(1);
    expect(s.tick.maxMs).toBe(50);
    // 平均 = (100*1 + 50)/101 ≈ 1.49
    expect(s.tick.avgMs).toBeGreaterThan(1.4);
    expect(s.tick.avgMs).toBeLessThan(1.6);
  });

  it("recordTickMs 忽略无效输入（负数/NaN）", () => {
    const m = createMetricsRegistry();
    m.recordTickMs(-5);
    m.recordTickMs(Number.NaN);
    expect(m.snapshot().tick.samples).toBe(0);
  });

  it("recordSettlement 计算失败率", () => {
    const m = createMetricsRegistry();
    m.recordSettlement(true);
    m.recordSettlement(true);
    m.recordSettlement(false);
    const s = m.snapshot();
    expect(s.settlement.total).toBe(3);
    expect(s.settlement.failed).toBe(1);
    expect(s.settlement.failureRatePct).toBe(33.3);
  });

  it("recordRoomPhase 增减计数且不为负", () => {
    const m = createMetricsRegistry();
    m.recordRoomPhase("IN_GAME", 1);
    m.recordRoomPhase("IN_GAME", 1);
    m.recordRoomPhase("IN_GAME", -1);
    expect(m.snapshot().rooms.IN_GAME).toBe(1);
    m.recordRoomPhase("IN_GAME", -5);
    expect(m.snapshot().rooms.IN_GAME).toBe(0);
  });

  it("setClients 非负", () => {
    const m = createMetricsRegistry();
    m.setClients(100);
    m.setClients(-1);
    expect(m.snapshot().clients).toBe(100);
  });

  it("startSampling 采集事件循环延迟样本（快照含 last/avg/max）", async () => {
    const m = createMetricsRegistry();
    m.startSampling(10);
    // 等待两次采样周期，让事件循环延迟样本出现
    await new Promise((resolve) => setTimeout(resolve, 60));
    const s = m.snapshot();
    expect(s.eventLoop.samples).toBeGreaterThan(0);
    expect(s.eventLoop.lastMs).toBeGreaterThanOrEqual(0);
    m.dispose();
  });
});
