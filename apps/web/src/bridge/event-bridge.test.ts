import { describe, expect, it } from "vitest";
import { EventBridge } from "./event-bridge.js";

describe("EventBridge", () => {
  it("订阅后可收到事件，载荷类型正确", () => {
    const bridge = new EventBridge();
    const received: Array<{ x: number; y: number }> = [];
    bridge.on("player:position", (p) => received.push(p));
    bridge.emit("player:position", { x: 10, y: 20 });
    expect(received).toEqual([{ x: 10, y: 20 }]);
  });

  it("on 返回的取消函数使监听器不再接收事件（幂等）", () => {
    const bridge = new EventBridge();
    let count = 0;
    const unsub = bridge.on("player:input", () => {
      count += 1;
    });
    bridge.emit("player:input", { up: true, down: false, left: false, right: false });
    unsub();
    unsub(); // 二次调用无副作用
    bridge.emit("player:input", { up: false, down: true, left: false, right: false });
    expect(count).toBe(1);
    expect(bridge.totalListenerCount).toBe(0);
  });

  it("同一监听器重复注册自动去重（防重复监听核心）", () => {
    const bridge = new EventBridge();
    let count = 0;
    const listener = (): void => {
      count += 1;
    };
    bridge.on("world:ready", listener);
    bridge.on("world:ready", listener);
    bridge.on("world:ready", listener);
    expect(bridge.listenerCount("world:ready")).toBe(1);
    bridge.emit("world:ready", { width: 1280, height: 720 });
    expect(count).toBe(1);
  });

  it("不同监听器互不影响；off 移除指定监听器", () => {
    const bridge = new EventBridge();
    let a = 0;
    let b = 0;
    const la = (): void => {
      a += 1;
    };
    const lb = (): void => {
      b += 1;
    };
    bridge.on("scene:change", la);
    bridge.on("scene:change", lb);
    bridge.off("scene:change", la);
    bridge.emit("scene:change", { from: "menu", to: "world" });
    expect(a).toBe(0);
    expect(b).toBe(1);
  });

  it("监听器内部取消订阅不影响本次分发（快照分发）", () => {
    const bridge = new EventBridge();
    const order: string[] = [];
    const la = (): void => {
      order.push("a");
    };
    const lb = (): void => {
      order.push("b");
      bridge.off("scene:change", la);
    };
    bridge.on("scene:change", la);
    bridge.on("scene:change", lb);
    bridge.emit("scene:change", { from: "menu", to: "world" });
    bridge.emit("scene:change", { from: "world", to: "menu" });
    expect(order).toEqual(["a", "b", "b"]); // 第一次 a+b；第二次仅 b
    expect(bridge.listenerCount("scene:change")).toBe(1);
  });

  it("clear 返回移除数量并清空全部", () => {
    const bridge = new EventBridge();
    bridge.on("world:ready", () => undefined);
    bridge.on("player:input", () => undefined);
    bridge.on("player:position", () => undefined);
    expect(bridge.clear()).toBe(3);
    expect(bridge.totalListenerCount).toBe(0);
    // 清空后再 emit 无副作用
    expect(() => bridge.emit("world:ready", { width: 1, height: 1 })).not.toThrow();
  });

  it("未订阅的事件 emit 无副作用", () => {
    const bridge = new EventBridge();
    expect(() => bridge.emit("game:start", {})).not.toThrow();
    expect(bridge.totalListenerCount).toBe(0);
  });
});
