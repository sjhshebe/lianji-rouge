import { describe, expect, it } from "vitest";
import { circleOverlapsRect, generateMap } from "./map-gen.ts";

describe("半随机地图（M3，文档 3.9）", () => {
  it("生成障碍与出生区/Boss 区配置", () => {
    const { obstacles, config } = generateMap(42);
    expect(config.bounds.width).toBe(1280);
    expect(config.bounds.height).toBe(720);
    expect(obstacles.length).toBeGreaterThan(0);
    expect(config.spawn).toEqual({ x: 640, y: 360 });
    expect(config.bossSpawn.x).toBeGreaterThan(config.spawn.x);
  });

  it("种子驱动：同种子地图一致，不同种子不同", () => {
    const a = generateMap(7);
    const b = generateMap(7);
    const c = generateMap(8);
    expect(a.obstacles.map((o) => o.id)).toEqual(b.obstacles.map((o) => o.id));
    expect(a.obstacles.map((o) => o.id)).not.toEqual(c.obstacles.map((o) => o.id));
  });

  it("出生区与 Boss 区无障碍（安全半径内无障碍）", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const { obstacles, config } = generateMap(seed);
      for (const ob of obstacles) {
        expect(
          circleOverlapsRect(config.spawn, 70, {
            x: ob.x,
            y: ob.y,
            width: ob.width,
            height: ob.height,
          }),
        ).toBe(false);
        expect(
          circleOverlapsRect(config.bossSpawn, 70, {
            x: ob.x,
            y: ob.y,
            width: ob.width,
            height: ob.height,
          }),
        ).toBe(false);
      }
    }
  });

  it("障碍数量有上限（性能约束）", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const { obstacles } = generateMap(seed);
      expect(obstacles.length).toBeLessThanOrEqual(10);
    }
  });
});
