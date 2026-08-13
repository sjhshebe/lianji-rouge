import Phaser from "phaser";
import type { EventBridge } from "../bridge/event-bridge.js";
import { MenuScene, WorldScene, WORLD_HEIGHT, WORLD_WIDTH } from "./scenes.js";

export interface GameHandle {
  game: Phaser.Game;
  /** 销毁游戏实例并清理事件桥订阅（组件卸载时调用）。 */
  destroy: () => void;
}

export interface CreateGameOptions {
  /** 挂载父元素；HEADLESS 测试传 null。 */
  parent?: HTMLElement | null;
  /** 是否无头模式（测试用，不创建渲染上下文）。 */
  headless?: boolean;
}

/**
 * 创建 Phaser 游戏实例（文档 5.4：Phaser 场景不直接发 HTTP，网络由 React/网络层持有）。
 *
 * 防重复监听设计：事件桥的订阅只在本工厂与 React 组件挂载时注册一次，
 * 场景 create() 只 emit 不 on——场景切换（stop/start）不会叠加监听器。
 */
export function createGame(bridge: EventBridge, options: CreateGameOptions = {}): GameHandle {
  const { parent = null, headless = false } = options;

  const game = new Phaser.Game({
    type: headless ? Phaser.HEADLESS : Phaser.AUTO,
    width: WORLD_WIDTH,
    height: WORLD_HEIGHT,
    parent: parent ?? undefined,
    backgroundColor: "#10131c",
    scene: [new MenuScene(bridge), new WorldScene(bridge)],
    // 空地图阶段无需物理/渲染增强，保持默认
  });

  const destroy = (): void => {
    game.destroy(true);
    // 事件桥由 React 持有，此处仅通知（订阅清理由组件卸载负责）
    bridge.emit("game:destroy", {});
  };

  return { game, destroy };
}
