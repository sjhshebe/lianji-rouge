import type { BridgeEventName, BridgeEvents, BridgeListener } from "./events.js";

/**
 * 类型化事件桥（文档 5.4）：React 与 Phaser 唯一的通信通道。
 *
 * 设计约束：
 * - 订阅返回取消函数，组件/场景卸载时必须调用（或调用 clear）避免重复监听；
 * - 同一事件同一监听器重复注册自动去重（Set 语义），杜绝场景切换后监听叠加；
 * - 事件名与载荷类型由 BridgeEvents 契约统一约束，两端类型安全。
 */
export class EventBridge {
  private readonly listeners = new Map<BridgeEventName, Set<BridgeListener<BridgeEventName>>>();

  /** 订阅事件，返回取消函数（幂等）。 */
  on<K extends BridgeEventName>(event: K, listener: BridgeListener<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as BridgeListener<BridgeEventName>);
    return () => this.off(event, listener);
  }

  /** 取消订阅（幂等，未订阅时无副作用）。 */
  off<K extends BridgeEventName>(event: K, listener: BridgeListener<K>): void {
    const set = this.listeners.get(event);
    if (!set) {
      return;
    }
    set.delete(listener as BridgeListener<BridgeEventName>);
    if (set.size === 0) {
      this.listeners.delete(event);
    }
  }

  /** 发布事件。载荷必须符合契约类型。 */
  emit<K extends BridgeEventName>(event: K, payload: BridgeEvents[K]): void {
    const set = this.listeners.get(event);
    if (!set) {
      return;
    }
    // 拷贝快照：监听器内部取消订阅不影响本次分发
    for (const listener of [...set]) {
      listener(payload);
    }
  }

  /** 全量清理（场景/组件卸载时调用），并返回已移除的监听器数量（测试断言用）。 */
  clear(): number {
    let removed = 0;
    for (const set of this.listeners.values()) {
      removed += set.size;
    }
    this.listeners.clear();
    return removed;
  }

  /** 某事件当前监听器数量（测试断言防重复监听用）。 */
  listenerCount(event: BridgeEventName): number {
    return this.listeners.get(event)?.size ?? 0;
  }

  /** 全部事件监听器总数。 */
  get totalListenerCount(): number {
    let total = 0;
    for (const set of this.listeners.values()) {
      total += set.size;
    }
    return total;
  }
}
