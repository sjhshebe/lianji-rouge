// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { EventBridge } from "../bridge/event-bridge.js";
import { LatencyBadge } from "./LatencyBadge.js";

function renderBadge(bridge: EventBridge): { container: HTMLElement; root: Root } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<LatencyBadge bridge={bridge} />);
  });
  return { container, root };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("LatencyBadge", () => {
  it("初始显示占位 —（无延迟数据）", () => {
    const bridge = new EventBridge();
    const { container, root } = renderBadge(bridge);
    expect(container.querySelector("[data-testid='latency-value']")?.textContent).toBe("—");
    // 绿色圆点存在
    expect(container.querySelector("[data-testid='latency-dot']")).not.toBeNull();
    act(() => root.unmount());
  });

  it("收到 net:latency 后显示 Nms（毫秒）", () => {
    const bridge = new EventBridge();
    const { container, root } = renderBadge(bridge);

    act(() => {
      bridge.emit("net:latency", { latencyMs: 42 });
    });
    expect(container.querySelector("[data-testid='latency-value']")?.textContent).toBe("42ms");

    act(() => {
      bridge.emit("net:latency", { latencyMs: 87 });
    });
    expect(container.querySelector("[data-testid='latency-value']")?.textContent).toBe("87ms");

    act(() => root.unmount());
  });

  it("卸载后取消订阅，桥无残留监听", () => {
    const bridge = new EventBridge();
    const { root } = renderBadge(bridge);
    expect(bridge.listenerCount("net:latency")).toBe(1);
    act(() => root.unmount());
    expect(bridge.listenerCount("net:latency")).toBe(0);
  });
});
