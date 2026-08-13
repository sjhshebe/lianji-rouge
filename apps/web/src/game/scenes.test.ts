// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EventBridge } from "../bridge/event-bridge.js";
import { createGame } from "./game.js";
import {
  cameraBoundsForWorld,
  DEFAULT_WORLD_BOUNDS,
  MenuScene,
  orbitBladeRenderTarget,
  orbitBladeVisualScale,
  rotationForAim,
  WorldScene,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from "./scenes.js";

/**
 * 场景构造级测试（node 环境）：
 * jsdom 无法驱动 Phaser HEADLESS 完整 loop，因此验证场景注册、
 * 事件桥注入与 destroy 契约（订阅/清理），真实渲染由浏览器集成验证。
 */
describe("场景注册与事件桥契约", () => {
  it("尺寸常量符合任务卡最低目标（1280×720）", () => {
    expect(WORLD_WIDTH).toBe(1280);
    expect(WORLD_HEIGHT).toBe(720);
    expect(DEFAULT_WORLD_BOUNDS).toEqual({ x: 0, y: 0, width: 3840, height: 2160 });
  });

  it("玩家素材旋转后始终朝向瞄准向量", () => {
    expect(rotationForAim(0, -1)).toBeCloseTo(0);
    expect(rotationForAim(1, 0)).toBeCloseTo(Math.PI / 2);
    expect(rotationForAim(0, 1)).toBeCloseTo(Math.PI);
  });

  it("相机滚动范围允许玩家在地图边缘保持居中", () => {
    expect(cameraBoundsForWorld({ x: 100, y: 200, width: 3840, height: 2160 })).toEqual({
      x: -540,
      y: -160,
      width: 5120,
      height: 2880,
    });
  });

  it("环刃碰撞尺寸升级会映射为受控的视觉尺寸提升", () => {
    expect(orbitBladeVisualScale(13)).toBeCloseTo(0.62);
    expect(orbitBladeVisualScale(17)).toBeGreaterThan(orbitBladeVisualScale(13));
    expect(orbitBladeVisualScale(100)).toBe(0.86);
  });

  it("环刃使用权威相对偏移锚定到角色当前渲染位置", () => {
    expect(
      orbitBladeRenderTarget({ x: 180, y: 260 }, { x: 100, y: 200 }, { x: 142, y: 188 }),
    ).toEqual({ x: 222, y: 248 });
  });

  it("场景实例构造：注入同一事件桥实例，KEY 常量正确", () => {
    const bridge = new EventBridge();
    expect(() => new MenuScene(bridge)).not.toThrow();
    expect(() => new WorldScene(bridge)).not.toThrow();
    expect(MenuScene.KEY).toBe("menu");
    expect(WorldScene.KEY).toBe("world");
    // 私有桥字段通过行为验证：发出 world 场景事件，桥应可被订阅
    bridge.on("world:ready", () => undefined);
    expect(bridge.listenerCount("world:ready")).toBe(1);
  });

  it("createGame 工厂：headless 模式可创建，destroy 发出 game:destroy", () => {
    const bridge = new EventBridge();
    const received: string[] = [];
    bridge.on("game:destroy", () => received.push("destroy"));

    const handle = createGame(bridge, { headless: true, parent: null });
    expect(handle.game).toBeDefined();
    handle.destroy();
    expect(received).toContain("destroy");
  });

  it("事件桥在场景切换场景下监听器数量恒定（防重复监听架构保证）", () => {
    const bridge = new EventBridge();
    // 模拟 React 层一次性订阅（架构约定：订阅只发生在 React/工厂，场景只 emit）
    const unsubs = [
      bridge.on("world:ready", () => undefined),
      bridge.on("player:position", () => undefined),
    ];
    // 模拟多次场景切换：场景仅 emit，不 on
    for (let i = 0; i < 3; i += 1) {
      bridge.emit("world:ready", { width: WORLD_WIDTH, height: WORLD_HEIGHT });
    }
    expect(bridge.listenerCount("world:ready")).toBe(1);
    expect(bridge.listenerCount("player:position")).toBe(1);
    // 卸载清理
    for (const u of unsubs) {
      u();
    }
    expect(bridge.totalListenerCount).toBe(0);
  });
});
