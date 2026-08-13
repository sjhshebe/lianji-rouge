/**
 * 固定时间步进器（文档 6.3）。
 *
 * 服务端权威模拟使用固定步长（默认 50ms = 20 Tick/s）：
 * - `accumulate(realDeltaMs)` 把真实流逝时间加入累积器；
 * - 每当累积器 ≥ 步长，执行一次 tick 回调并扣除步长；
 * - 单次追赶上限 `maxCatchUpTicks` 防止事件循环卡顿后无限追帧（文档 6.3）；
 * - 追帧溢出部分丢弃，避免"死亡螺旋"。
 *
 * 纯逻辑、无定时器，便于单元测试与容器内节流。
 */

export interface FixedTimestepOptions {
  /** 固定步长（ms），默认 50（20 Tick/s）。 */
  stepMs?: number;
  /** 单次累积后最大追赶 tick 数，默认 5。 */
  maxCatchUpTicks?: number;
}

export interface FixedTimestep {
  readonly stepMs: number;
  /** 当前累积但未消费的时间（ms，恒 < stepMs + 溢出被丢弃）。 */
  readonly accumulatedMs: number;
  /**
   * 累加真实流逝时间。每凑满一个步长即调用一次 tick。
   * @returns 本次实际执行的 tick 数（≥ 0，受 maxCatchUpTicks 限制）。
   */
  accumulate(realDeltaMs: number, tick: () => void): number;
  /** 重置累积器（房间重置/关闭时调用，文档 6.1 CLOSED 清理）。 */
  reset(): void;
}

export function createFixedTimestep(options: FixedTimestepOptions = {}): FixedTimestep {
  const stepMs = options.stepMs ?? 50;
  const maxCatchUpTicks = options.maxCatchUpTicks ?? 5;

  if (!(stepMs > 0) || !Number.isFinite(stepMs)) {
    throw new Error(`[fixed-timestep] stepMs 必须为正有限数，收到 ${stepMs}`);
  }
  if (!(maxCatchUpTicks > 0) || !Number.isInteger(maxCatchUpTicks)) {
    throw new Error(`[fixed-timestep] maxCatchUpTicks 必须为正整数，收到 ${maxCatchUpTicks}`);
  }

  let accumulated = 0;

  const accumulate = (realDeltaMs: number, tick: () => void): number => {
    // 拒绝非有限或负的时间增量（时钟回拨按 0 处理，防止状态倒退）
    if (!Number.isFinite(realDeltaMs) || realDeltaMs < 0) {
      return 0;
    }
    accumulated += realDeltaMs;

    let ticks = 0;
    // 最多追赶 maxCatchUpTicks 帧，超出部分丢弃（防事件循环卡顿后的无限追帧）
    while (accumulated >= stepMs && ticks < maxCatchUpTicks) {
      accumulated -= stepMs;
      tick();
      ticks += 1;
    }
    if (ticks === maxCatchUpTicks) {
      // 仍可能残留 >= stepMs 的累积，直接丢弃溢出，避免下次继续追赶
      accumulated = 0;
    }
    return ticks;
  };

  const reset = (): void => {
    accumulated = 0;
  };

  return {
    stepMs,
    get accumulatedMs() {
      return accumulated;
    },
    accumulate,
    reset,
  };
}
