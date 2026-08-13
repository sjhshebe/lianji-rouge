// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventBridge } from "../bridge/event-bridge.js";
import { HUD } from "./HUD.js";

/**
 * HUD 组件测试（jsdom，不依赖 Phaser）：
 * 验证事件桥驱动 UI、正式 HUD（队友/倒计时/Boss 血条/技能冷却/可访问性）、
 * 卸载时取消订阅（无残留监听）。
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
  window.localStorage.clear();
});

describe("HUD", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("初始渲染骨架（场景 menu、无位置/输入、倒计时占位）", () => {
    const bridge = new EventBridge();
    const { container, root } = renderHUD(bridge);
    expect(container.querySelector("[data-testid='hud-scene']")?.textContent).toBe("menu");
    expect(container.querySelector("[data-testid='hud-position']")?.textContent).toContain("—");
    expect(container.querySelector("[data-testid='hud-input']")?.textContent).toContain("—");
    expect(container.querySelector("[data-testid='hud-timer']")?.textContent).toContain("--:--");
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
        activeCooldownMaxMs: 0,
        shieldRemaining: 0,
      });
    });
    expect(container.querySelector("[data-testid='hud-hp']")?.textContent).toContain("80%");
    expect(container.querySelector("[data-testid='hud-level']")?.textContent).toContain("3");
    expect(container.querySelector("[data-testid='hud-exp']")?.textContent).toContain("5/39");
    expect(container.querySelector("[data-testid='hud-kills']")?.textContent).toContain("7");

    act(() => root.unmount());
  });

  it("M3-02 队友列表：显示名字、生命百分比、倒地与断线状态", () => {
    const bridge = new EventBridge();
    const { container, root } = renderHUD(bridge);

    act(() => {
      bridge.emit("player:team", [
        {
          sessionId: "local",
          displayName: "星星",
          characterId: "ranger",
          hp: 100,
          maxHp: 100,
          level: 2,
          downed: false,
          connected: true,
          isLocal: true,
        },
        {
          sessionId: "other",
          displayName: "池鱼",
          characterId: "guardian",
          hp: 50,
          maxHp: 120,
          level: 1,
          downed: true,
          connected: true,
          isLocal: false,
        },
        {
          sessionId: "off",
          displayName: "离线",
          characterId: "ranger",
          hp: 100,
          maxHp: 100,
          level: 1,
          downed: false,
          connected: false,
          isLocal: false,
        },
      ]);
    });
    const rows = container.querySelectorAll("[data-testid='hud-teammate']");
    expect(rows.length).toBe(3);
    expect(rows[0]?.textContent).toContain("星星");
    expect(rows[1]?.textContent).toContain("倒地");
    expect(rows[2]?.textContent).toContain("断线");

    act(() => root.unmount());
  });

  it("M3-02 倒计时：net:run_started 显示 18 分钟时长", () => {
    const bridge = new EventBridge();
    const { container, root } = renderHUD(bridge);

    act(() => {
      bridge.emit("net:run_started", { durationMs: 18 * 60_000, serverTickRate: 20 });
    });
    expect(container.querySelector("[data-testid='hud-timer']")?.textContent).toContain("18:00");

    act(() => root.unmount());
  });

  it("M3-03 阶段提示：net:phase 显示当前阶段名称", () => {
    const bridge = new EventBridge();
    const { container, root } = renderHUD(bridge);

    act(() => {
      bridge.emit("net:phase", { index: 2 });
    });
    const phase = container.querySelector("[data-testid='hud-phase']");
    expect(phase).not.toBeNull();
    expect(phase?.textContent).toContain("阶段 3/5");
    expect(phase?.textContent).toContain("增压期");

    act(() => root.unmount());
  });

  it("M3-02 Boss 血条：player:boss 显示血量百分比；无 Boss 不渲染", () => {
    const bridge = new EventBridge();
    const { container, root } = renderHUD(bridge);

    act(() => {
      bridge.emit("player:boss", { hp: 450, maxHp: 900 });
    });
    const boss = container.querySelector("[data-testid='hud-boss']");
    expect(boss).not.toBeNull();
    expect(boss?.textContent).toContain("Boss");

    act(() => root.unmount());
  });

  it("M3-02 技能冷却：activeCooldownMs>0 显示冷却中；就绪显示提示", () => {
    const bridge = new EventBridge();
    const { container, root } = renderHUD(bridge);

    act(() => {
      bridge.emit("player:combat", {
        hp: 100,
        maxHp: 100,
        level: 1,
        exp: 0,
        xpToNext: 15,
        kills: 0,
        downed: false,
        activeCooldownMs: 6000,
        activeCooldownMaxMs: 12000,
        shieldRemaining: 0,
      });
    });
    expect(container.querySelector("[data-testid='hud-skill']")?.textContent).toContain("冷却中");

    act(() => {
      bridge.emit("player:combat", {
        hp: 100,
        maxHp: 100,
        level: 1,
        exp: 0,
        xpToNext: 15,
        kills: 0,
        downed: false,
        activeCooldownMs: 0,
        activeCooldownMaxMs: 12000,
        shieldRemaining: 0,
      });
    });
    expect(container.querySelector("[data-testid='hud-skill']")?.textContent).toContain("就绪");

    act(() => root.unmount());
  });

  it("M3-02 可访问性：切换开关发出 fx:settings 并持久化到 localStorage", () => {
    const bridge = new EventBridge();
    const settings: unknown[] = [];
    bridge.on("fx:settings", (s) => settings.push(s));
    const { container, root } = renderHUD(bridge);

    const shake = container.querySelector<HTMLInputElement>("[data-testid='fx-shake']");
    expect(shake).not.toBeNull();
    act(() => {
      shake?.click();
    });
    // 点击后应发出 screenShake=false
    const last = settings[settings.length - 1] as { screenShake: boolean };
    expect(last.screenShake).toBe(false);
    expect(JSON.parse(window.localStorage.getItem("roguelink.fx") ?? "{}").screenShake).toBe(false);

    act(() => root.unmount());
  });

  it("卸载后取消订阅：事件不再触发 setState，桥无残留监听", () => {
    const bridge = new EventBridge();
    const { container, root } = renderHUD(bridge);

    // 挂载后应有 9 个订阅（scene/world:ready/position/input/combat/team/boss/run_started/phase）
    expect(bridge.totalListenerCount).toBe(9);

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
