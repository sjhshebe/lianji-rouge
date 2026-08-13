/**
 * 运行指标（M4-02，开发文档 12.2 监控项）。
 *
 * 覆盖：
 * - 房间 Tick 平均/p95（recordTickMs，滑动窗口；文档 12.1 p95 < 10ms）；
 * - 事件循环延迟（startSampling 定时采样；文档 12.1 p95 < 20ms）；
 * - 内存（snapshot 时读取 process.memoryUsage）；
 * - 连接数（setClients，由传输层/房间统计注入）；
 * - 各阶段房间数（recordRoomPhase）；
 * - 结算成功率/失败率（recordSettlement，文档 12.2 结算失败率）。
 *
 * 全部为内存操作（Tick 内调用 recordTickMs 不阻塞），无数据库/网络访问（文档 12/16.5）。
 * 通过 /health/metrics 暴露（app.ts）。
 */
import { performance } from "node:perf_hooks";

export interface RoomPhaseCounts {
  LOBBY: number;
  LOADING: number;
  IN_GAME: number;
  SETTLING: number;
  CLOSED: number;
}

export interface MetricsSnapshot {
  /** 进程运行时长（秒）。 */
  uptimeSec: number;
  memory: {
    rssMb: number;
    heapUsedMb: number;
    heapTotalMb: number;
  };
  /** 事件循环延迟采样（毫秒），最近 N 次采样的平均/最大。 */
  eventLoop: { samples: number; avgMs: number; maxMs: number; lastMs: number };
  tick: { samples: number; avgMs: number; p95Ms: number; maxMs: number };
  clients: number;
  rooms: RoomPhaseCounts;
  settlement: { total: number; failed: number; failureRatePct: number };
}

export interface MetricsRegistry {
  /** 记录一次模拟 Tick 耗时（毫秒，由房间 simulationTick 调用）。 */
  recordTickMs(ms: number): void;
  /** 记录一次结算结果（成功/失败，由房间结算持久化调用）。 */
  recordSettlement(success: boolean): void;
  /** 更新某阶段房间数（房间创建/转换/销毁时调用；delta=+1/-1）。 */
  recordRoomPhase(phase: keyof RoomPhaseCounts, delta: number): void;
  /** 设置当前客户端连接数。 */
  setClients(count: number): void;
  /** 启动事件循环延迟采样（dispose 时停止）。 */
  startSampling(intervalMs?: number): void;
  /** 停止采样并清理定时器。 */
  dispose(): void;
  /** 生成当前指标快照。 */
  snapshot(): MetricsSnapshot;
}

/** 事件循环延迟采样窗口大小（最近采样数）。 */
const EVENT_LOOP_SAMPLES = 30;
/** Tick 耗时滑动窗口大小（≈5 分钟 @20 tick/s）。 */
const TICK_SAMPLE_LIMIT = 6000;

/** 计算升序数组中 p95 分位值。 */
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? 0;
}

export function createMetricsRegistry(): MetricsRegistry {
  const tickMs: number[] = [];
  let settlementTotal = 0;
  let settlementFailed = 0;
  let clients = 0;
  let sampler: NodeJS.Timeout | null = null;
  const eventLoopDelays: number[] = [];
  const rooms: RoomPhaseCounts = {
    LOBBY: 0,
    LOADING: 0,
    IN_GAME: 0,
    SETTLING: 0,
    CLOSED: 0,
  };
  const startedAt = Date.now();

  /** 采样一次事件循环延迟：setTimeout(0) 实际延迟。 */
  const sampleEventLoopOnce = (): void => {
    const start = performance.now();
    setTimeout(() => {
      const delay = performance.now() - start;
      eventLoopDelays.push(delay);
      if (eventLoopDelays.length > EVENT_LOOP_SAMPLES) {
        eventLoopDelays.shift();
      }
    }, 0);
  };

  return {
    recordTickMs(ms: number): void {
      if (!Number.isFinite(ms) || ms < 0) {
        return;
      }
      tickMs.push(ms);
      if (tickMs.length > TICK_SAMPLE_LIMIT) {
        tickMs.shift();
      }
    },
    recordSettlement(success: boolean): void {
      settlementTotal += 1;
      if (!success) {
        settlementFailed += 1;
      }
    },
    recordRoomPhase(phase: keyof RoomPhaseCounts, delta: number): void {
      rooms[phase] = Math.max(0, rooms[phase] + delta);
    },
    setClients(count: number): void {
      if (Number.isFinite(count) && count >= 0) {
        clients = count;
      }
    },
    startSampling(intervalMs = 10_000): void {
      if (sampler) {
        return;
      }
      sampleEventLoopOnce();
      sampler = setInterval(sampleEventLoopOnce, intervalMs);
      sampler.unref?.();
    },
    dispose(): void {
      if (sampler) {
        clearInterval(sampler);
        sampler = null;
      }
    },
    snapshot(): MetricsSnapshot {
      const mem = process.memoryUsage();
      const sortedTicks = [...tickMs].sort((a, b) => a - b);
      const tickAvg =
        sortedTicks.length > 0
          ? sortedTicks.reduce((sum, v) => sum + v, 0) / sortedTicks.length
          : 0;
      const ev = eventLoopDelays;
      return {
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
        memory: {
          rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
          heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
          heapTotalMb: Math.round((mem.heapTotal / 1024 / 1024) * 10) / 10,
        },
        eventLoop: {
          samples: ev.length,
          avgMs:
            ev.length > 0 ? Math.round((ev.reduce((s, v) => s + v, 0) / ev.length) * 100) / 100 : 0,
          maxMs: ev.length > 0 ? Math.round(Math.max(...ev) * 100) / 100 : 0,
          lastMs: ev.length > 0 ? Math.round(ev[ev.length - 1]! * 100) / 100 : 0,
        },
        tick: {
          samples: sortedTicks.length,
          avgMs: Math.round(tickAvg * 100) / 100,
          p95Ms: Math.round(percentile(sortedTicks, 95) * 100) / 100,
          maxMs:
            sortedTicks.length > 0
              ? Math.round(sortedTicks[sortedTicks.length - 1]! * 100) / 100
              : 0,
        },
        clients,
        rooms: { ...rooms },
        settlement: {
          total: settlementTotal,
          failed: settlementFailed,
          failureRatePct:
            settlementTotal > 0 ? Math.round((settlementFailed / settlementTotal) * 1000) / 10 : 0,
        },
      };
    },
  };
}
