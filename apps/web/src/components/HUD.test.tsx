// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { EventBridge } from "../bridge/event-bridge.js";
import { HUD } from "./HUD.js";

/**
 * HUD 组件测试（jsdom，不依赖 Phaser）：
 * 验证事件桥驱动 UI、卸载时取消订阅（无残留监听）。
 */

function renderHUD(bridge: EventBridge): { container: HTMLElement; root: Root } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<HUD bridge={bridge} />);
  });
  return { container, root };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("HUD", () => {
  it("初始渲染骨架（场景 menu、无位置/输入）", () => {
    const bridge = new EventBridge();
    const { container, root } = renderHUD(bridge);
    expect(container.querySelector("[data-testid='hud-scene']")?.textContent).toBe("menu");
    expect(container.querySelector("[data-testid='hud-position']")?.textContent).toContain("—");
    expect(container.querySelector("[data-testid='hud-input']")?.textContent).toContain("—");
    act(() => root.unmount());
  });

  it("事件驱动更新：world:ready 与 player:position", () => {
    const bridge = new EventBridge();
    const { container, root } = renderHUD(bridge);

    act(() => {
      bridge.emit("world:ready", { width: 1280, height: 720 });
      bridge.emit("player:position", { x: 100, y: 200 });
    });
    expect(container.querySelector("[data-testid='hud-scene']")?.textContent).toBe("world");
    expect(container.querySelector("[data-testid='hud-position']")?.textContent).toContain(
      "100, 200",
    );

    act(() => root.unmount());
  });

  it("输入摘要更新：player:input 显示方向", () => {
    const bridge = new EventBridge();
    const { container, root } = renderHUD(bridge);

    act(() => {
      bridge.emit("player:input", { up: true, down: false, left: true, right: false });
    });
    expect(container.querySelector("[data-testid='hud-input']")?.textContent).toContain("上");
    expect(container.querySelector("[data-testid='hud-input']")?.textContent).toContain("左");

    act(() => root.unmount());
  });

  it("战斗状态更新：player:combat 显示生命/等级/经验/击杀", () => {
    const bridge = new EventBridge();
    const { container, root } = renderHUD(bridge);

    act(() => {
      bridge.emit("player:combat", {
        hp: 80,
        maxHp: 100,
        level: 3,
        exp: 5,
        xpToNext: 39,
        kills: 7,
        downed: false,
        activeCooldownMs: 0,
        shieldRemaining: 0,
      });
    });
    expect(container.querySelector("[data-testid='hud-hp']")?.textContent).toContain("80%");
    expect(container.querySelector("[data-testid='hud-level']")?.textContent).toContain("3");
    expect(container.querySelector("[data-testid='hud-exp']")?.textContent).toContain("5/39");
    expect(container.querySelector("[data-testid='hud-kills']")?.textContent).toContain("7");

    act(() => root.unmount());
  });

  it("卸载后取消订阅：事件不再触发 setState，桥无残留监听", () => {
    const bridge = new EventBridge();
    const { container, root } = renderHUD(bridge);

    // 挂载后应有 5 个订阅（scene:change/world:ready/player:position/player:input/player:combat）
    expect(bridge.totalListenerCount).toBe(5);

    act(() => root.unmount());
    expect(bridge.totalListenerCount).toBe(0);

    // 卸载后 emit 不抛错且无副作用
    expect(() => {
      act(() => {
        bridge.emit("player:position", { x: 1, y: 2 });
      });
    }).not.toThrow();
    // 卸载后 React 树被清空，容器内无 HUD 元素
    expect(container.querySelector("[data-testid='hud-position']")).toBeNull();
  });
});
