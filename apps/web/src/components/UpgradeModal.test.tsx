// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventBridge } from "../bridge/event-bridge.js";
import { UpgradeModal } from "./UpgradeModal.js";

function renderModal(
  bridge: EventBridge,
  chooseUpgrade: (c: string, o: string) => void = () => undefined,
) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<UpgradeModal bridge={bridge} chooseUpgrade={chooseUpgrade} />);
  });
  return { container, root };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("UpgradeModal（M2-02）", () => {
  it("无待选选项时不渲染弹窗", () => {
    const bridge = new EventBridge();
    const { container, root } = renderModal(bridge);
    expect(container.querySelector("[data-testid='upgrade-modal']")).toBeNull();
    act(() => root.unmount());
  });

  it("收到 player:upgrade_options 后显示三选一选项", () => {
    const bridge = new EventBridge();
    const { container, root } = renderModal(bridge);

    act(() => {
      bridge.emit("player:upgrade_options", {
        options: ["up_damage", "up_max_hp", "up_move_speed"],
        upgrades: {},
      });
    });
    const modal = container.querySelector("[data-testid='upgrade-modal']");
    expect(modal).not.toBeNull();
    expect(container.querySelectorAll("[data-testid^='upgrade-option-']").length).toBe(3);
    expect(container.querySelector("[data-testid='upgrade-option-0']")?.textContent).toContain(
      "强弩弦",
    );
    expect(container.querySelector("[data-testid='upgrade-option-0']")?.textContent).toContain(
      "武器伤害提高 3 点",
    );
    expect(container.querySelector("[data-testid='upgrade-option-0']")?.textContent).not.toContain(
      "up_damage",
    );

    act(() => root.unmount());
  });

  it("点击选项发送 upgrade.choose（commandId 非空）", () => {
    const bridge = new EventBridge();
    const chooseUpgrade = vi.fn();
    const { container, root } = renderModal(bridge, chooseUpgrade);

    act(() => {
      bridge.emit("player:upgrade_options", {
        options: ["up_damage", "up_max_hp"],
        upgrades: {},
      });
    });
    act(() => {
      (container.querySelector("[data-testid='upgrade-option-1']") as HTMLButtonElement).click();
    });
    expect(chooseUpgrade).toHaveBeenCalledTimes(1);
    const [commandId, optionId] = chooseUpgrade.mock.calls[0] as [string, string];
    expect(optionId).toBe("up_max_hp");
    expect(commandId.length).toBeGreaterThan(0);

    act(() => root.unmount());
  });

  it("按 1/2/3 快捷键选择对应选项", () => {
    const bridge = new EventBridge();
    const chooseUpgrade = vi.fn();
    const { root } = renderModal(bridge, chooseUpgrade);

    act(() => {
      bridge.emit("player:upgrade_options", {
        options: ["up_damage", "up_max_hp", "up_move_speed"],
        upgrades: {},
      });
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "2" }));
    });
    expect(chooseUpgrade).toHaveBeenCalledTimes(1);
    const [, optionId] = chooseUpgrade.mock.calls[0] as [string, string];
    expect(optionId).toBe("up_max_hp");

    act(() => root.unmount());
  });

  it("空选项数组关闭弹窗；卸载后无残留监听", () => {
    const bridge = new EventBridge();
    const { container, root } = renderModal(bridge);

    act(() => {
      bridge.emit("player:upgrade_options", { options: ["up_damage"], upgrades: {} });
    });
    expect(container.querySelector("[data-testid='upgrade-modal']")).not.toBeNull();
    act(() => {
      bridge.emit("player:upgrade_options", { options: [], upgrades: {} });
    });
    expect(container.querySelector("[data-testid='upgrade-modal']")).toBeNull();

    expect(bridge.listenerCount("player:upgrade_options")).toBe(1);
    act(() => root.unmount());
    expect(bridge.listenerCount("player:upgrade_options")).toBe(0);
  });

  it("使用内容配置对应的中文文案与真实等级上限", () => {
    const bridge = new EventBridge();
    const { container, root } = renderModal(bridge);

    act(() => {
      bridge.emit("player:upgrade_options", {
        options: ["up_pierce", "up_pulse_radius", "up_max_hp"],
        upgrades: { up_pierce: 1, up_pulse_radius: 2, up_max_hp: 4 },
      });
    });

    const cards = container.querySelectorAll("[data-testid^='upgrade-option-']");
    expect(cards[0]?.textContent).toContain("贯穿箭头");
    expect(cards[0]?.textContent).toContain("1 / 3");
    expect(cards[0]?.textContent).toContain("升级至 Lv.2");
    expect(cards[1]?.textContent).toContain("脉冲扩张");
    expect(cards[1]?.textContent).toContain("2 / 4");
    expect(cards[2]?.textContent).toContain("坚韧体魄");
    expect(cards[2]?.textContent).toContain("4 / 5");

    act(() => root.unmount());
  });

  it("环绕飞刃技能链使用中文名称与专属效果说明", () => {
    const bridge = new EventBridge();
    const { container, root } = renderModal(bridge);

    act(() => {
      bridge.emit("player:upgrade_options", {
        options: ["up_orbit_blade", "up_orbit_blade_count", "up_orbit_blade_damage"],
        upgrades: { up_orbit_blade: 1, up_orbit_blade_count: 1 },
      });
    });

    expect(container.textContent).toContain("旋刃护体");
    expect(container.textContent).toContain("持续环绕角色");
    expect(container.textContent).toContain("多重旋刃");
    expect(container.textContent).toContain("锋刃淬炼");
    expect(container.textContent).not.toContain("up_orbit_blade");

    act(() => root.unmount());
  });
});
