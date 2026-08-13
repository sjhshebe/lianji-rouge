// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventBridge } from "../bridge/event-bridge.js";
import { ResultOverlay } from "./ResultOverlay.js";

function renderOverlay(bridge: EventBridge): { container: HTMLElement; root: Root } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<ResultOverlay bridge={bridge} />);
  });
  return { container, root };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("ResultOverlay（M2-03）", () => {
  it("无结算结果时不渲染", () => {
    const bridge = new EventBridge();
    const { container, root } = renderOverlay(bridge);
    expect(container.querySelector("[data-testid='result-overlay']")).toBeNull();
    act(() => root.unmount());
  });

  it("victory 结算显示胜负与统计", () => {
    const bridge = new EventBridge();
    const { container, root } = renderOverlay(bridge);

    act(() => {
      bridge.emit("net:run_ended", {
        outcome: "victory",
        durationMs: 180_000,
        stats: { kills: 12, damageDealt: 1500, damageTaken: 320, levels: 6 },
      });
    });
    expect(container.querySelector("[data-testid='result-overlay']")).not.toBeNull();
    expect(container.textContent).toContain("胜利");
    expect(container.querySelector("[data-testid='stat-kills']")?.textContent).toBe("12");
    expect(container.querySelector("[data-testid='stat-damage']")?.textContent).toBe("1500");
    expect(container.textContent).toContain("3 分 0 秒");

    act(() => root.unmount());
  });

  it("defeat 结算显示团灭；卸载后无残留监听", () => {
    const bridge = new EventBridge();
    const { container, root } = renderOverlay(bridge);

    act(() => {
      bridge.emit("net:run_ended", {
        outcome: "defeat",
        durationMs: 90_000,
        stats: { kills: 3, damageDealt: 400, damageTaken: 900, levels: 1 },
      });
    });
    expect(container.textContent).toContain("团灭");
    expect(bridge.listenerCount("net:run_ended")).toBe(1);

    act(() => root.unmount());
    expect(bridge.listenerCount("net:run_ended")).toBe(0);
  });

  it("M3-02 显示救援统计（stat-revives）", () => {
    const bridge = new EventBridge();
    const { container, root } = renderOverlay(bridge);

    act(() => {
      bridge.emit("net:run_ended", {
        outcome: "victory",
        durationMs: 180_000,
        stats: { kills: 12, damageDealt: 1500, damageTaken: 320, levels: 6, revives: 3 },
      });
    });
    expect(container.querySelector("[data-testid='stat-revives']")?.textContent).toBe("3");

    act(() => root.unmount());
  });

  it("M3-02 构筑展示：每玩家角色/武器/升级列表与个人统计", () => {
    const bridge = new EventBridge();
    const { container, root } = renderOverlay(bridge);

    act(() => {
      bridge.emit("net:run_ended", {
        outcome: "victory",
        durationMs: 180_000,
        stats: {
          kills: 12,
          damageDealt: 1500,
          damageTaken: 320,
          levels: 6,
          revives: 1,
          kills_s1: 8,
          damage_s1: 1100,
          level_s1: 6,
          kills_s2: 4,
          damage_s2: 400,
          level_s2: 3,
        },
        build: [
          {
            playerId: "s1",
            displayName: "星星",
            characterId: "ranger",
            weaponId: "weapon_crossbow",
            upgrades: { up_damage: 3, up_fire_rate: 2 },
          },
          {
            playerId: "s2",
            displayName: "池鱼",
            characterId: "guardian",
            weaponId: "weapon_arcane_pulse",
            upgrades: {},
          },
        ],
      });
    });
    const builds = container.querySelectorAll("[data-testid='result-build']");
    expect(builds.length).toBe(2);
    expect(builds[0]?.textContent).toContain("星星");
    expect(builds[0]?.textContent).toContain("ranger");
    expect(builds[0]?.textContent).toContain("damage ×3");
    expect(builds[0]?.textContent).toContain("fire rate ×2");
    expect(builds[0]?.textContent).toContain("Lv.6");
    expect(builds[1]?.textContent).toContain("无升级");

    act(() => root.unmount());
  });

  it("M3-02 再来一局按钮发出 game:restart 事件", () => {
    const bridge = new EventBridge();
    const restart = vi.fn();
    bridge.on("game:restart", restart);
    const { container, root } = renderOverlay(bridge);

    act(() => {
      bridge.emit("net:run_ended", {
        outcome: "defeat",
        durationMs: 90_000,
        stats: { kills: 1 },
      });
    });
    const button = container.querySelector<HTMLButtonElement>("[data-testid='result-restart']");
    expect(button).not.toBeNull();
    act(() => {
      button?.click();
    });
    expect(restart).toHaveBeenCalledWith({});

    act(() => root.unmount());
  });
});
