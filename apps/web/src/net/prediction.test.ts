import { describe, expect, it } from "vitest";
import {
  createPredictor,
  PREDICTION_SNAP_PX,
  type AuthoritySnapshot,
  type PendingInput,
} from "./prediction.js";

const BOUNDS = { x: 0, y: 0, width: 1280, height: 720 };
const SPEED = 220;
const TICK_MS = 50;

function create(opts: Partial<{ speed: number; snapThresholdPx: number }> = {}) {
  return createPredictor({
    bounds: BOUNDS,
    speed: opts.speed ?? SPEED,
    snapThresholdPx: opts.snapThresholdPx ?? PREDICTION_SNAP_PX,
  });
}

/** 首个权威快照：出生在中心。 */
const firstSnapshot: AuthoritySnapshot = { x: 640, y: 360, lastProcessedSeq: 0 };

describe("Predictor 本地预测", () => {
  it("未收到权威快照前不移动（未初始化）", () => {
    const p = create();
    p.applyLocalInput({ moveX: 1, moveY: 0 }, 16);
    expect(p.position).toEqual({ x: 0, y: 0 });
  });

  it("收到首个快照后本地输入立即移动（预测，不等服务端）", () => {
    const p = create();
    p.reconcile(firstSnapshot);
    expect(p.position).toEqual({ x: 640, y: 360 });

    p.applyLocalInput({ moveX: 1, moveY: 0 }, 16);
    const expected = (SPEED * 16) / 1000;
    expect(p.position.x).toBeCloseTo(640 + expected, 6);
    expect(p.position.y).toBe(360);
  });

  it("斜向移动不加速（复用 movement 归一化）", () => {
    const p = create();
    p.reconcile(firstSnapshot);
    p.applyLocalInput({ moveX: 1, moveY: 1 }, 50);
    const dist = Math.hypot(p.position.x - 640, p.position.y - 360);
    expect(dist).toBeCloseTo((SPEED * 50) / 1000, 6);
  });

  it("零输入不移动", () => {
    const p = create();
    p.reconcile(firstSnapshot);
    p.applyLocalInput({ moveX: 0, moveY: 0 }, 100);
    expect(p.position).toEqual({ x: 640, y: 360 });
  });
});

describe("Predictor 输入队列", () => {
  it("enqueueSent 按 seq 排序", () => {
    const p = create();
    const inputs: PendingInput[] = [
      { seq: 3, moveX: 0, moveY: 1 },
      { seq: 1, moveX: 1, moveY: 0 },
      { seq: 2, moveX: -1, moveY: 0 },
    ];
    inputs.forEach((i) => p.enqueueSent(i));
    expect(p.pending.map((i) => i.seq)).toEqual([1, 2, 3]);
  });

  it("enqueueSent 推进 nextSeq", () => {
    const p = create();
    expect(p.nextSeq).toBe(1);
    p.enqueueSent({ seq: 5, moveX: 1, moveY: 0 });
    expect(p.nextSeq).toBe(6);
  });
});

describe("Predictor 权威校正", () => {
  it("移除已确认输入（seq ≤ lastProcessedSeq）", () => {
    const p = create();
    p.reconcile(firstSnapshot);
    p.enqueueSent({ seq: 1, moveX: 1, moveY: 0 });
    p.enqueueSent({ seq: 2, moveX: 1, moveY: 0 });
    p.enqueueSent({ seq: 3, moveX: 1, moveY: 0 });

    p.reconcile({ x: 651, y: 360, lastProcessedSeq: 2 });
    expect(p.pending.map((i) => i.seq)).toEqual([3]);
  });

  it("从权威位置重放未确认输入", () => {
    const p = create();
    p.reconcile(firstSnapshot);
    // 本地预测走了 3 帧（seq 1..3）
    p.enqueueSent({ seq: 1, moveX: 1, moveY: 0 });
    p.enqueueSent({ seq: 2, moveX: 1, moveY: 0 });
    p.enqueueSent({ seq: 3, moveX: 1, moveY: 0 });
    p.applyLocalInput({ moveX: 1, moveY: 0 }, TICK_MS * 3);

    // 服务端只确认了 seq 1（位置 = 中心 + 1 tick 移动）
    const tickDist = (SPEED * TICK_MS) / 1000;
    const result = p.reconcile({ x: 640 + tickDist, y: 360, lastProcessedSeq: 1 });
    // 重放 seq 2、3 = 权威位置 + 2 tick
    expect(result.corrected.x).toBeCloseTo(640 + tickDist + 2 * tickDist, 6);
  });

  it("大误差直接纠正（snapped）", () => {
    const p = create();
    p.reconcile(firstSnapshot);
    p.applyLocalInput({ moveX: 1, moveY: 0 }, 500); // 本地预测跑很远
    const result = p.reconcile({ x: 640, y: 360, lastProcessedSeq: 0 });
    expect(result.snapped).toBe(true);
    expect(p.position).toEqual({ x: 640, y: 360 });
  });

  it("小误差不直纠（保留本地预测位置，上层平滑插值）", () => {
    const p = create();
    p.reconcile(firstSnapshot);
    p.enqueueSent({ seq: 1, moveX: 1, moveY: 0 });
    p.applyLocalInput({ moveX: 1, moveY: 0 }, TICK_MS);
    // 服务端确认 seq 1：权威位置与预测接近（< 阈值）
    const tickDist = (SPEED * TICK_MS) / 1000;
    const result = p.reconcile({ x: 640 + tickDist, y: 360, lastProcessedSeq: 1 });
    expect(result.snapped).toBe(false);
    expect(result.error).toBeLessThan(PREDICTION_SNAP_PX);
    // 位置不被强制覆盖（保留预测位置）
    expect(p.position.x).toBeCloseTo(640 + tickDist, 6);
  });

  it("首个快照直接采用权威位置", () => {
    const p = create();
    const result = p.reconcile({ x: 100, y: 200, lastProcessedSeq: 0 });
    expect(result.snapped).toBe(true);
    expect(p.position).toEqual({ x: 100, y: 200 });
  });
});

describe("Predictor reset", () => {
  it("reset 清空队列并重置位置", () => {
    const p = create();
    p.reconcile(firstSnapshot);
    p.enqueueSent({ seq: 1, moveX: 1, moveY: 0 });
    p.reset({ x: 320, y: 240 });
    expect(p.pending).toEqual([]);
    expect(p.position).toEqual({ x: 320, y: 240 });
  });

  it("reset 不带位置时回到未初始化状态", () => {
    const p = create();
    p.reconcile(firstSnapshot);
    p.reset();
    expect(p.pending).toEqual([]);
    expect(p.position).toEqual({ x: 0, y: 0 });
    // 未初始化时不移动
    p.applyLocalInput({ moveX: 1, moveY: 0 }, 16);
    expect(p.position).toEqual({ x: 0, y: 0 });
  });
});

describe("Predictor 动态世界边界", () => {
  it("收到大地图边界后可继续越过旧边界移动", () => {
    const p = create();
    p.reconcile({ x: 1260, y: 360, lastProcessedSeq: 0 });
    p.setBounds({ x: 0, y: 0, width: 3840, height: 2160 });

    p.applyLocalInput({ moveX: 1, moveY: 0 }, 1000);

    expect(p.position.x).toBeCloseTo(1480, 6);
    expect(p.position.y).toBe(360);
  });

  it("边界缩小时把现有位置钳制回新地图", () => {
    const p = createPredictor({
      bounds: { x: 100, y: 200, width: 2000, height: 1200 },
      radius: 16,
    });
    p.reconcile({ x: 2000, y: 1300, lastProcessedSeq: 0 });

    p.setBounds({ x: 100, y: 200, width: 800, height: 600 });

    expect(p.position).toEqual({ x: 884, y: 784 });
  });
});
