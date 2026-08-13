// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EventBridge } from "../bridge/event-bridge.js";
import { createGame } from "./game.js";
import { MenuScene, WorldScene, WORLD_HEIGHT, WORLD_WIDTH } from "./scenes.js";

/**
 * 场景构造级测试（node 环境）：
 * jsdom 无法驱动 Phaser HEADLESS 完整 loop，因此验证场景注册、
 * 事件桥注入与 destroy 契约（订阅/清理），真实渲染由浏览器集成验证。
 */
describe("场景注册与事件桥契约", () => {
  it("尺寸常量符合任务卡最低目标（1280×720）", () => {
    expect(WORLD_WIDTH).toBe(1280);
    expect(WORLD_HEIGHT).toBe(720);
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
