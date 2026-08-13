/**
 * 远端实体快照插值（文档 6.3/6.4，M1-07）。
 *
 * 服务端以 10–20 次/s 下发状态，客户端以 60 FPS 渲染。直接使用最新快照
 * 会产生抖动/瞬移。本模块维护约 100ms 的快照缓冲：
 *
 * - 渲染时间 = now - 插值延迟（默认 100ms）；
 * - 在缓冲中找 ≤ 渲染时间的最新快照 A 与下一个快照 B，按时间比例线性插值；
 * - 缓冲不足时允许有限外推（≤ 200ms），按最新快照的速度方向继续移动；
 * - 外推超限时钳制在最后已知位置（避免穿墙/瞬移）。
 *
 * 纯逻辑模块，不依赖 Phaser/网络层。
 */

export interface Snapshot {
  /** 服务端快照接收时间（客户端本地毫秒时间戳）。 */
  t: number;
  x: number;
  y: number;
}

export interface InterpolationOptions {
  /** 插值延迟（ms），默认 100。 */
  delayMs?: number;
  /** 最大外推时长（ms），默认 200。 */
  maxExtrapolationMs?: number;
  /** 快照缓冲上限（防止异常堆积）。 */
  maxBufferSize?: number;
}

export interface RemoteInterpolator {
  /**
   * 接收一个快照（按 t 递增顺序推送；乱序快照按时间插入）。
   * @returns 缓冲当前快照数。
   */
  push(snapshot: Snapshot): number;
  /**
   * 计算渲染位置。
   * @param now 当前本地毫秒时间。
   * @returns 插值/外推后的位置。
   */
  sample(now: number): { x: number; y: number };
  /** 清空缓冲（对局结束/重连）。 */
  reset(): void;
}

export function createRemoteInterpolator(options: InterpolationOptions = {}): RemoteInterpolator {
  const delayMs = options.delayMs ?? 100;
  const maxExtrapolationMs = options.maxExtrapolationMs ?? 200;
  const maxBufferSize = options.maxBufferSize ?? 32;

  let buffer: Snapshot[] = [];

  const push = (snapshot: Snapshot): number => {
    if (
      !Number.isFinite(snapshot.t) ||
      !Number.isFinite(snapshot.x) ||
      !Number.isFinite(snapshot.y)
    ) {
      return buffer.length; // 拒绝非法快照
    }
    buffer.push(snapshot);
    buffer.sort((a, b) => a.t - b.t);
    if (buffer.length > maxBufferSize) {
      buffer = buffer.slice(buffer.length - maxBufferSize);
    }
    return buffer.length;
  };

  const sample = (now: number): { x: number; y: number } => {
    if (buffer.length === 0) {
      return { x: 0, y: 0 };
    }
    const renderTime = now - delayMs;

    // 缓冲最老快照比渲染时间还新：外推（用最老的相邻两个快照求速度）
    if (buffer[0]!.t > renderTime) {
      return extrapolate(now, renderTime);
    }

    // 缓冲最新快照比渲染时间旧：数据不足，钳制在最新快照（有限外推逻辑）
    const last = buffer[buffer.length - 1]!;
    if (last.t <= renderTime) {
      return extrapolate(now, renderTime);
    }

    // 常规插值：找 renderTime 两侧的快照
    for (let i = 0; i < buffer.length - 1; i++) {
      const a = buffer[i]!;
      const b = buffer[i + 1]!;
      if (a.t <= renderTime && b.t >= renderTime) {
        const span = b.t - a.t;
        if (span <= 0) {
          return { x: b.x, y: b.y };
        }
        const t = (renderTime - a.t) / span;
        return {
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
        };
      }
    }
    // 理论上不会到达（前面已覆盖边界情况）
    return { x: last.x, y: last.y };
  };

  const extrapolate = (now: number, renderTime: number): { x: number; y: number } => {
    if (buffer.length < 2) {
      // 只有一个快照：不做速度外推，钳制在该位置
      const only = buffer[buffer.length - 1]!;
      return { x: only.x, y: only.y };
    }
    const a = buffer[buffer.length - 2]!;
    const b = buffer[buffer.length - 1]!;
    const span = b.t - a.t;
    if (span <= 0) {
      return { x: b.x, y: b.y };
    }
    const vx = (b.x - a.x) / span;
    const vy = (b.y - a.y) / span;
    // 有限外推：从最新快照起，最多外推 maxExtrapolationMs
    const dt = Math.min(Math.max(renderTime - b.t, 0), maxExtrapolationMs);
    return {
      x: b.x + vx * dt,
      y: b.y + vy * dt,
    };
  };

  const reset = (): void => {
    buffer = [];
  };

  return { push, sample, reset };
}
