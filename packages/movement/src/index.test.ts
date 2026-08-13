import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLAYER_SPEED,
  MAX_PLAYER_SPEED,
  clampToRect,
  computeMoveDelta,
  moveAndClamp,
  normalizeMovement,
} from "./index.js";

describe("normalizeMovement 移动向量归一化", () => {
  it("零向量返回零向量", () => {
    expect(normalizeMovement(0, 0)).toEqual({ x: 0, y: 0 });
  });

  it("单位长度向量保持不变", () => {
    expect(normalizeMovement(1, 0)).toEqual({ x: 1, y: 0 });
    expect(normalizeMovement(0, 1)).toEqual({ x: 0, y: 1 });
  });

  it("斜向输入归一化到单位长度（不加速，文档 6.2）", () => {
    const v = normalizeMovement(1, 1);
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(1, 10);
  });

  it("超范围向量也归一化（服务端校验后的兜底）", () => {
    const v = normalizeMovement(3, 4);
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(1, 10);
    expect(v.x).toBeCloseTo(0.6, 10);
    expect(v.y).toBeCloseTo(0.8, 10);
  });

  it("NaN/Infinity 输入返回零向量（文档 6.2 拒绝非有限值）", () => {
    expect(normalizeMovement(NaN, 0)).toEqual({ x: 0, y: 0 });
    expect(normalizeMovement(0, Infinity)).toEqual({ x: 0, y: 0 });
    expect(normalizeMovement(-Infinity, NaN)).toEqual({ x: 0, y: 0 });
  });
});

describe("computeMoveDelta 位移计算", () => {
  it("正向移动产生正确位移", () => {
    const { dx, dy } = computeMoveDelta(1, 0, DEFAULT_PLAYER_SPEED, 1000);
    expect(dx).toBeCloseTo(DEFAULT_PLAYER_SPEED, 10);
    expect(dy).toBeCloseTo(0, 10);
  });

  it("50ms tick 位移为速度的 5%", () => {
    const { dx } = computeMoveDelta(1, 0, DEFAULT_PLAYER_SPEED, 50);
    expect(dx).toBeCloseTo((DEFAULT_PLAYER_SPEED * 50) / 1000, 10);
  });

  it("斜向移动位移长度等于 速度×时间（不因斜向变快）", () => {
    const { dx, dy } = computeMoveDelta(1, 1, DEFAULT_PLAYER_SPEED, 1000);
    expect(Math.hypot(dx, dy)).toBeCloseTo(DEFAULT_PLAYER_SPEED, 10);
  });

  it("超过速度上限的输入被钳制（文档 3.4 上下限）", () => {
    const { dx } = computeMoveDelta(1, 0, MAX_PLAYER_SPEED * 10, 1000);
    expect(dx).toBeLessThanOrEqual(MAX_PLAYER_SPEED);
    expect(dx).toBeCloseTo(MAX_PLAYER_SPEED, 10);
  });

  it("负速度被钳制为 0（不反向移动）", () => {
    const { dx, dy } = computeMoveDelta(1, 0, -100, 1000);
    expect(dx).toBe(0);
    expect(dy).toBe(0);
  });

  it("非法输入返回零位移（文档 6.2）", () => {
    expect(computeMoveDelta(NaN, 0, DEFAULT_PLAYER_SPEED, 50)).toEqual({ dx: 0, dy: 0 });
    expect(computeMoveDelta(1, Infinity, DEFAULT_PLAYER_SPEED, 50)).toEqual({ dx: 0, dy: 0 });
    expect(computeMoveDelta(1, 0, NaN, 50)).toEqual({ dx: 0, dy: 0 });
    expect(computeMoveDelta(1, 0, DEFAULT_PLAYER_SPEED, NaN)).toEqual({ dx: 0, dy: 0 });
    expect(computeMoveDelta(1, 0, DEFAULT_PLAYER_SPEED, -50)).toEqual({ dx: 0, dy: 0 });
  });
});

describe("clampToRect 边界碰撞钳制", () => {
  const bounds = { x: 0, y: 0, width: 1280, height: 720 };
  const radius = 16;

  it("边界内位置保持不变", () => {
    expect(clampToRect({ x: 640, y: 360, radius }, bounds)).toEqual({ x: 640, y: 360 });
  });

  it("越过左/上边界被钳回（距离边界 radius）", () => {
    expect(clampToRect({ x: -10, y: 0, radius }, bounds)).toEqual({ x: radius, y: radius });
  });

  it("越过右/下边界被钳回", () => {
    expect(clampToRect({ x: 2000, y: 2000, radius }, bounds)).toEqual({
      x: 1280 - radius,
      y: 720 - radius,
    });
  });

  it("非法矩形边界返回 {0,0}（文档 6.2 防污染）", () => {
    expect(
      clampToRect({ x: 640, y: 360, radius }, { x: NaN, y: 0, width: 100, height: 100 }),
    ).toEqual({ x: 0, y: 0 });
    expect(clampToRect({ x: 640, y: 360, radius }, { x: 0, y: 0, width: 0, height: 100 })).toEqual({
      x: 0,
      y: 0,
    });
  });
});

describe("moveAndClamp 移动 + 碰撞组合", () => {
  it("正常移动后仍被钳制在边界内", () => {
    const pos = moveAndClamp(
      { x: 640, y: 360 },
      5000,
      5000,
      {
        x: 0,
        y: 0,
        width: 1280,
        height: 720,
      },
      16,
    );
    expect(pos.x).toBeLessThanOrEqual(1280 - 16);
    expect(pos.y).toBeLessThanOrEqual(720 - 16);
  });

  it("NaN 位置返回 {0,0}（文档 6.2）", () => {
    expect(
      moveAndClamp({ x: NaN, y: 360 }, 10, 10, { x: 0, y: 0, width: 1280, height: 720 }, 16),
    ).toEqual({ x: 0, y: 0 });
  });
});
