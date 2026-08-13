/**
 * 客户端本地预测与权威校正（文档 6.4，M1-07）。
 *
 * 纯逻辑模块（不依赖 Phaser/网络层），便于单元测试：
 *
 * 预测（客户端手感）：
 * - 客户端采集输入后立即本地应用移动（降低 150ms 往返下的手感延迟）；
 * - 每个输入带递增 seq，进入 pending 队列；
 *
 * 校正（服务端权威）：
 * - 收到权威快照（position + lastProcessedSeq）后：
 *   1. 移除 seq ≤ lastProcessedSeq 的已确认输入；
 *   2. 从权威位置出发，重放剩余未确认输入（每帧 50ms 服务端步长）；
 *   3. 对比重放结果与本地预测位置：误差小 → 平滑过渡；误差大 → 直接纠正。
 *
 * 约束（文档 6.4）：伤害/掉落/升级等玩法效果仍等待服务端确认，
 * 本模块只预测移动位置，不提前修改任何权威数值。
 */

import {
  clampToRect,
  computeMoveDelta,
  type Circle,
  type Rect,
  type Vec2,
} from "@roguelink/movement";

/** 待确认的本地输入帧。 */
export interface PendingInput {
  seq: number;
  moveX: number;
  moveY: number;
}

/** 单帧预测模拟的输入摘要（来自键盘采集）。 */
export interface LocalInput {
  moveX: number;
  moveY: number;
}

/** 权威快照（服务端回传）。 */
export interface AuthoritySnapshot {
  x: number;
  y: number;
  lastProcessedSeq: number;
}

export interface PredictionOptions {
  /** 玩家移动速度（px/s），与服务端一致。 */
  speed: number;
  /** 服务端 tick 步长（ms），重放未确认输入时使用。 */
  tickMs: number;
  /** 世界边界。 */
  bounds: Rect;
  /** 玩家半径（边界钳制）。 */
  radius: number;
  /** 小误差平滑阈值（px），超过则直接纠正。 */
  snapThresholdPx: number;
}

/** 预测器实例。 */
export interface Predictor {
  /** 当前预测位置。 */
  position: Vec2;
  /** 未确认输入队列（按 seq 升序）。 */
  pending: readonly PendingInput[];
  /** 下一个待发送的输入序号。 */
  nextSeq: number;
  /**
   * 本地应用一帧输入（立即移动，发送前调用）。
   * @param dtMs 帧时长（ms）
   */
  applyLocalInput(input: LocalInput, dtMs: number): void;
  /** 记录一个已发送（待服务端确认）的输入。 */
  enqueueSent(input: PendingInput): void;
  /**
   * 应用服务端权威快照：
   * 丢弃已确认输入 → 重放未确认 → 按误差平滑或直纠。
   * @returns 校正结果（供上层决定是否视觉插值）。
   */
  reconcile(snapshot: AuthoritySnapshot): {
    corrected: Vec2;
    /** 误差是否超过阈值（大误差直纠）。 */
    snapped: boolean;
    /** 校正前后距离（px）。 */
    error: number;
  };
  /** 更新权威世界边界（game.started 下发后调用）。 */
  setBounds(bounds: Rect): void;
  /** 重置（断线重连等场景）。 */
  reset(position?: Vec2): void;
}

export interface CreatePredictorOptions {
  speed?: number;
  tickMs?: number;
  bounds?: Rect;
  radius?: number;
  snapThresholdPx?: number;
}

const DEFAULT_TICK_MS = 50;
const DEFAULT_RADIUS = 16;
const DEFAULT_SNAP_PX = 32;

/** 创建预测器。初始位置由首个权威快照回填（预测未确认前不移动）。 */
export function createPredictor(options: CreatePredictorOptions = {}): Predictor {
  const tickMs = options.tickMs ?? DEFAULT_TICK_MS;
  const radius = options.radius ?? DEFAULT_RADIUS;
  let bounds: Rect = { ...(options.bounds ?? { x: 0, y: 0, width: 1280, height: 720 }) };
  const snapThresholdPx = options.snapThresholdPx ?? DEFAULT_SNAP_PX;
  const speed = options.speed ?? 220;

  let position: Vec2 = { x: 0, y: 0 };
  let pending: PendingInput[] = [];
  let nextSeq = 1;
  let initialized = false;

  const moveBy = (input: LocalInput, dtMs: number, radiusOverride = radius): Vec2 => {
    const { dx, dy } = computeMoveDelta(input.moveX, input.moveY, speed, dtMs);
    return clampToRect({ x: position.x + dx, y: position.y + dy, radius: radiusOverride }, bounds);
  };

  const applyLocalInput = (input: LocalInput, dtMs: number): void => {
    if (!initialized || dtMs <= 0) {
      return;
    }
    position = moveBy(input, dtMs);
  };

  const enqueueSent = (input: PendingInput): void => {
    // 序号严格递增（客户端本地生成，防御性去重）
    if (input.seq >= nextSeq) {
      nextSeq = input.seq + 1;
    }
    pending = [...pending, input].sort((a, b) => a.seq - b.seq);
  };

  const reconcile = (
    snapshot: AuthoritySnapshot,
  ): {
    corrected: Vec2;
    snapped: boolean;
    error: number;
  } => {
    const { x, y, lastProcessedSeq } = snapshot;
    const wasInitialized = initialized;
    initialized = true;

    // 1. 移除已确认输入（seq ≤ lastProcessedSeq）
    const unconfirmed = pending.filter((p) => p.seq > lastProcessedSeq);
    pending = unconfirmed;

    // 2. 从权威位置重放未确认输入（每个按服务端 tick 步长）
    let replay: Vec2 = { x, y };
    for (const input of unconfirmed) {
      const { dx, dy } = computeMoveDelta(input.moveX, input.moveY, speed, tickMs);
      replay = clampToRect({ x: replay.x + dx, y: replay.y + dy, radius }, bounds);
    }

    // 3. 误差判定：大误差直纠，小误差保留本地预测位置由上层平滑插值
    const error = wasInitialized ? Math.hypot(position.x - replay.x, position.y - replay.y) : 0;
    const snapped = !wasInitialized || error > snapThresholdPx;
    if (snapped) {
      position = replay;
    }
    return { corrected: replay, snapped, error };
  };

  const reset = (newPosition?: Vec2): void => {
    position = newPosition ?? { x: 0, y: 0 };
    pending = [];
    initialized = newPosition !== undefined;
  };

  const setBounds = (nextBounds: Rect): void => {
    bounds = { ...nextBounds };
    if (initialized) {
      position = clampToRect({ ...position, radius }, bounds);
    }
  };

  return {
    get position() {
      return position;
    },
    get pending() {
      return pending;
    },
    get nextSeq() {
      return nextSeq;
    },
    applyLocalInput,
    enqueueSent,
    reconcile,
    setBounds,
    reset,
  };
}

/** 便捷导出：供场景层使用的常量。 */
export const PREDICTION_TICK_MS = DEFAULT_TICK_MS;
export const PREDICTION_RADIUS = DEFAULT_RADIUS;
export const PREDICTION_SNAP_PX = DEFAULT_SNAP_PX;

export type { Circle, Rect, Vec2 };
