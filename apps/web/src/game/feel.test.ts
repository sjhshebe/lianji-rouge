/**
 * game-feel 反馈工具测试（M3-02）。
 *
 * createTraumaController 是纯逻辑（不依赖 Phaser 渲染上下文），
 * 验证 skill game-feel 的 trauma 模型：
 * - 加伤累加并 clamp 到 [0,1]（hit 是叠加不是重置）；
 * - 指数衰减（trauma² 使小创伤几乎不动、大创伤明显）；
 * - 输出始终平滑（sin 采样，非逐帧随机）且不超过最大偏移；
 * - enabled=false 时关闭震动（可访问性开关）；
 * - reset 归零。
 */
import { describe, expect, it } from "vitest";
import { createTraumaController, type TraumaController } from "./feel.js";

describe("createTraumaController（屏幕震动）", () => {
  it("初始无震动：update 返回零偏移", () => {
    const c: TraumaController = createTraumaController();
    expect(c.update(16)).toEqual({ x: 0, y: 0 });
  });

  it("addTrauma 累加且 clamp 到 [0,1]（多次命中叠加，超过 1 封顶）", () => {
    const c = createTraumaController();
    c.addTrauma(0.6);
    c.addTrauma(0.6); // 1.2 → clamp 1
    // 内部无法直接读 trauma，但满创伤时偏移应达到最大幅度（maxOffset 默认 12）
    const shake = c.update(1);
    expect(Math.hypot(shake.x, shake.y)).toBeGreaterThan(0);
    expect(Math.abs(shake.x)).toBeLessThanOrEqual(12);
    expect(Math.abs(shake.y)).toBeLessThanOrEqual(12);
  });

  it("无效输入（负数/NaN/0）不增加创伤", () => {
    const c = createTraumaController();
    c.addTrauma(-1);
    c.addTrauma(Number.NaN);
    c.addTrauma(0);
    expect(c.update(16)).toEqual({ x: 0, y: 0 });
  });

  it("trauma 随时间衰减：连续 update 后偏移趋近零并最终归零", () => {
    const c = createTraumaController({ decay: 2, maxOffset: 12 });
    c.addTrauma(1);
    const first = c.update(16);
    expect(Math.hypot(first.x, first.y)).toBeGreaterThan(0);
    // 衰减 2/s，16ms/帧：模拟 5 秒后 trauma 归零
    for (let i = 0; i < 400; i += 1) {
      c.update(16);
    }
    expect(c.update(16)).toEqual({ x: 0, y: 0 });
  });

  it("输出平滑：相邻帧偏移连续（非逐帧随机抖动）", () => {
    const c = createTraumaController();
    c.addTrauma(0.8);
    const a = c.update(16);
    const b = c.update(16);
    // 平滑采样：相邻帧差异应远小于单帧随机跳变
    expect(Math.abs(b.x - a.x)).toBeLessThan(4);
    expect(Math.abs(b.y - a.y)).toBeLessThan(4);
  });

  it("enabled=false 时关闭震动（可访问性：降低屏幕震动）", () => {
    const c = createTraumaController();
    c.enabled = false;
    c.addTrauma(1);
    expect(c.update(16)).toEqual({ x: 0, y: 0 });
  });

  it("reset 归零创伤", () => {
    const c = createTraumaController();
    c.addTrauma(1);
    expect(c.update(16).x).not.toBe(0);
    c.reset();
    expect(c.update(16)).toEqual({ x: 0, y: 0 });
  });

  it("maxOffset 限制最大幅度（可配置）", () => {
    const c = createTraumaController({ maxOffset: 5 });
    c.addTrauma(1);
    for (let i = 0; i < 100; i += 1) {
      const s = c.update(16);
      expect(Math.abs(s.x)).toBeLessThanOrEqual(5);
      expect(Math.abs(s.y)).toBeLessThanOrEqual(5);
    }
  });
});
