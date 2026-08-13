// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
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
});
