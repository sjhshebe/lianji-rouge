import { useEffect, useRef, type JSX } from "react";
import type { EventBridge } from "../bridge/event-bridge.js";
import { createGame } from "./game.js";
import { WorldScene } from "./scenes.js";

/**
 * Phaser 挂载容器（文档 5.4）：游戏实例生命周期绑定 React 组件。
 * 卸载时销毁游戏实例（destroy 通知事件桥），杜绝残留定时器/渲染循环。
 * 组件卸载 → 取消订阅：事件桥的订阅由 HUD 等消费组件各自清理。
 * React → Phaser：订阅 game:start，切换进入世界场景。
 */
export function GameCanvas({
  bridge,
  onWorldReady,
}: {
  bridge: EventBridge;
  onWorldReady?: () => void;
}): JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) {
      return;
    }
    // Register before starting the scene so the initial world:ready event cannot be lost.
    const unsubscribeReady = onWorldReady ? bridge.on("world:ready", onWorldReady) : undefined;
    const handle = createGame(bridge, { parent: el });
    // 挂载即进入世界场景（"进入演示场景"意图由 React 点击驱动；
    // 不在挂载前 emit 事件，避免事件在订阅建立前丢失的时序竞态）
    handle.game.scene.start(WorldScene.KEY);
    const unsubscribe = bridge.on("game:start", () => {
      handle.game.scene.start(WorldScene.KEY);
    });
    return () => {
      unsubscribe();
      unsubscribeReady?.();
      handle.destroy();
    };
  }, [bridge, onWorldReady]);

  return (
    <div
      ref={containerRef}
      style={{
        width: "100%",
        aspectRatio: "16 / 9",
        maxWidth: 1280,
        margin: "0 auto",
        background: "#10131c",
        border: "1px solid #2a3040",
        borderRadius: 8,
        overflow: "hidden",
      }}
    />
  );
}
