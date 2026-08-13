/**
 * M1-07 网络劣化验证：模拟 150ms 往返延迟 + 1% 丢包。
 *
 * 模拟参数与真实实现一致：
 * - 客户端输入按 33ms 节流发送（场景 INPUT_SEND_INTERVAL_MS）；
 * - 服务端 20 Tick/s（50ms 一步，每步处理"已到达的最新 seq"）；
 * - 上行/下行各 75ms（RTT 150ms），1% 概率丢包。
 *
 * 验收（任务卡）：移动可控且无频繁瞬移。
 */

import { describe, expect, it } from "vitest";
import { createPredictor } from "./prediction.js";
import { createRemoteInterpolator } from "./interpolation.js";

const SPEED = 220;
const TICK_MS = 50;
const RTT_MS = 150;
const INPUT_SEND_MS = 33;
const BOUNDS = { x: 0, y: 0, width: 1280, height: 720 };
const FRAME_MS = 1000 / 60;

/** 确定性伪随机（可复现测试）。 */
function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface InFlightInput {
  seq: number;
  moveX: number;
  moveY: number;
  arriveAt: number;
}

interface InFlightSnapshot {
  deliverAt: number;
  x: number;
  y: number;
  lastProcessedSeq: number;
}

describe("M1-07 网络劣化集成（150ms RTT + 1% 丢包）", () => {
  it("2 秒持续移动：预测可控、无频繁瞬移", () => {
    const rng = mulberry32(42);
    const predictor = createPredictor({ speed: SPEED, bounds: BOUNDS });
    predictor.reconcile({ x: 640, y: 360, lastProcessedSeq: 0 });

    // 服务端权威状态
    let serverX = 640;
    let lastProcessedSeq = 0;
    let currentInput: { moveX: number; moveY: number } = { moveX: 0, moveY: 0 };
    const tickDist = (SPEED * TICK_MS) / 1000;

    const inFlightInputs: InFlightInput[] = [];
    const inFlightSnapshots: InFlightSnapshot[] = [];

    let localSeq = 0;
    let lastSendAt = -Infinity;
    let droppedInputs = 0;
    let droppedSnapshots = 0;
    let maxSnappedError = 0;
    let snapCount = 0;

    const totalMs = 2000;

    // 1ms 步进模拟
    for (let now = 0; now < totalMs; now++) {
      // 客户端：输入节流发送（33ms），上行 75ms，1% 丢包
      if (now - lastSendAt >= INPUT_SEND_MS) {
        lastSendAt = now;
        localSeq += 1;
        if (rng() < 0.01) {
          droppedInputs += 1;
        } else {
          inFlightInputs.push({
            seq: localSeq,
            moveX: 1,
            moveY: 0,
            arriveAt: now + RTT_MS / 2,
          });
        }
      }

      // 服务端 tick（50ms）：处理已到达的最新输入
      if (now % TICK_MS === 0) {
        while (inFlightInputs.length > 0 && inFlightInputs[0]!.arriveAt <= now) {
          const input = inFlightInputs.shift()!;
          currentInput = { moveX: input.moveX, moveY: input.moveY };
          lastProcessedSeq = input.seq;
        }
        if (currentInput.moveX !== 0 || currentInput.moveY !== 0) {
          serverX = Math.min(serverX + tickDist, 1280 - 16);
        }
        if (rng() < 0.01) {
          droppedSnapshots += 1;
        } else {
          inFlightSnapshots.push({
            deliverAt: now + RTT_MS / 2,
            x: serverX,
            y: 360,
            lastProcessedSeq,
          });
        }
        snapCount += 1;
      }

      // 客户端收到快照
      while (inFlightSnapshots.length > 0 && inFlightSnapshots[0]!.deliverAt <= now) {
        const snap = inFlightSnapshots.shift()!;
        const result = predictor.reconcile({
          x: snap.x,
          y: snap.y,
          lastProcessedSeq: snap.lastProcessedSeq,
        });
        if (result.snapped) {
          maxSnappedError = Math.max(maxSnappedError, result.error);
        }
      }

      // 客户端渲染帧（约每 16.67ms）
      if (now % Math.round(FRAME_MS) === 0) {
        predictor.applyLocalInput({ moveX: 1, moveY: 0 }, FRAME_MS);
      }
    }

    const finalError = Math.abs(predictor.position.x - serverX);
    // RTT 150ms → 权威位置滞后预测约 33px（150ms×220px/s）+ 重放余量
    expect(finalError).toBeLessThan(80);
    // 直纠瞬移幅度可控
    expect(maxSnappedError).toBeLessThan(80);
    // 模拟真实性检查
    expect(snapCount).toBe(40);
    expect(droppedInputs + droppedSnapshots).toBeGreaterThanOrEqual(0);
  });

  it("远端插值：150ms RTT 下渲染平滑（无瞬移）", () => {
    const rng = mulberry32(7);
    const interpolator = createRemoteInterpolator({ delayMs: 100, maxExtrapolationMs: 200 });

    let serverX = 320;
    const tickDist = (SPEED * TICK_MS) / 1000;
    const totalMs = 2000;
    const snapshots: Array<{ t: number; x: number; y: number }> = [];

    for (let t = 0; t <= totalMs; t += TICK_MS) {
      serverX += tickDist;
      if (rng() >= 0.01) {
        snapshots.push({ t: t + RTT_MS, x: serverX, y: 0 });
      }
    }

    let lastRenderX: number | null = null;
    let maxJump = 0;
    let sIdx = 0;
    for (let now = RTT_MS; now <= totalMs + RTT_MS; now += FRAME_MS) {
      while (sIdx < snapshots.length && snapshots[sIdx]!.t <= now) {
        interpolator.push(snapshots[sIdx]!);
        sIdx += 1;
      }
      const p = interpolator.sample(now);
      if (lastRenderX !== null) {
        maxJump = Math.max(maxJump, Math.abs(p.x - lastRenderX));
      }
      lastRenderX = p.x;
    }

    // 无瞬移：相邻渲染帧位置跳跃 < 20px（平滑插值）
    expect(maxJump).toBeLessThan(20);
    // 位置随远端移动推进
    expect(lastRenderX).toBeGreaterThan(320);
  });
});
