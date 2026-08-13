/**
 * game-feel 反馈工具（M3-02，文档 4.4 可访问性 + skill game-feel）。
 *
 * 原则（skill game-feel）：
 * - 反馈分层且短暂：一次受击 = 震动 + 伤害数字 + 命中闪光 + 相机红闪，全部 <200ms 内返回静止；
 * - 震动作用于视觉容器（不移动模拟实体，避免与碰撞/瞄准脱节）；
 * - 震动用 trauma 模型：加伤 → 指数衰减 → 平滑 sin 采样（非逐帧随机，避免高频抖动）；
 * - 伤害数字/闪光/震动按重要性分级：击杀 small、受击 medium、Boss 大招 large；
 * - 全部反馈可通过可访问性设置关闭（降低震动/关闭伤害数字）。
 *
 * Phaser 依赖仅限 feel.ts 内（其余模块调用本工具，保持类型边界清晰）。
 */
import type Phaser from "phaser";

export interface TraumaOptions {
  /** trauma/秒 衰减速率（越大恢复越快）。 */
  decay?: number;
  /** 最大偏移（px），trauma=1 时达到。 */
  maxOffset?: number;
  /** 最大旋转（弧度，默认 0：俯视角旋转易致眩晕，保留接口）。 */
  maxRoll?: number;
}

export interface TraumaController {
  enabled: boolean;
  /** 追加创伤（累加不重置），自动 clamp 到 [0,1]。 */
  addTrauma(amount: number): void;
  /** 每帧调用（deltaMs），返回本帧应施加到世界容器的偏移。 */
  update(deltaMs: number): { x: number; y: number };
  /** 复位（场景切换/禁用时）。 */
  reset(): void;
}

/**
 * Trauma 震动控制器（skill game-feel 模式 1）：
 * shake = trauma²（小伤害几乎不动，大伤害明显），相位固定频率的 sin 采样保证平滑。
 */
export function createTraumaController(options: TraumaOptions = {}): TraumaController {
  const decay = options.decay ?? 1.4;
  const maxOffset = options.maxOffset ?? 12;
  const maxRoll = options.maxRoll ?? 0;
  let trauma = 0;
  let phase = 0;

  return {
    enabled: true,
    addTrauma(amount: number): void {
      if (!this.enabled || !Number.isFinite(amount) || amount <= 0) {
        return;
      }
      trauma = Math.min(1, Math.max(0, trauma + amount));
    },
    update(deltaMs: number): { x: number; y: number } {
      if (trauma <= 0) {
        return { x: 0, y: 0 };
      }
      trauma = Math.max(0, trauma - (decay * deltaMs) / 1000);
      const shake = trauma * trauma;
      phase += (deltaMs / 1000) * 30;
      // 归一化滚动（roll 保留接口；俯视角默认 0）
      void maxRoll;
      return {
        x: maxOffset * shake * Math.sin(phase * 1.7),
        y: maxOffset * shake * Math.sin(phase * 2.3),
      };
    },
    reset(): void {
      trauma = 0;
      phase = 0;
    },
  };
}

export interface DamageTextOptions {
  color?: string;
  fontSize?: number;
  /** 是否暴击（更大字号 + 金色）。 */
  crit?: boolean;
  /** 可选容器：文本加入容器以跟随世界震动。 */
  container?: Phaser.GameObjects.Container;
}

/**
 * 伤害数字（skill game-feel 模式：飘字反馈）。
 * 上浮 + 淡出后自动销毁；文本为表现层，不承载权威事实。
 */
export function spawnDamageText(
  scene: Phaser.Scene,
  x: number,
  y: number,
  text: string,
  options: DamageTextOptions = {},
): Phaser.GameObjects.Text {
  const crit = options.crit ?? false;
  const fontSize = options.fontSize ?? (crit ? 20 : 15);
  const color = options.color ?? (crit ? "#ffd700" : "#ffffff");
  const obj = scene.add
    .text(x, y - 16, text, {
      fontFamily: "monospace",
      fontSize: `${fontSize}px`,
      color,
      fontStyle: "bold",
      stroke: "#000000",
      strokeThickness: 3,
    })
    .setOrigin(0.5)
    .setDepth(1000);
  if (options.container) {
    options.container.add(obj);
  }
  scene.tweens.add({
    targets: obj,
    y: y - 42,
    alpha: 0,
    duration: 650,
    ease: "Cubic.easeOut",
    onComplete: () => obj.destroy(),
  });
  return obj;
}

/** 命中闪光：目标 tint 闪白后恢复（skill game-feel：命中反馈）。 */
export function flashHit(
  scene: Phaser.Scene,
  obj: Phaser.GameObjects.GameObject,
  durationMs = 90,
): void {
  const tintable = obj as Phaser.GameObjects.Image;
  const prevTint = tintable.tintTopLeft;
  tintable.setTintFill(0xffffff);
  scene.time.delayedCall(durationMs, () => {
    if (tintable.active) {
      tintable.setTint(prevTint);
    }
  });
}

/**
 * 轻量 hit-stop（skill game-feel 模式 2）：短暂降速后恢复。
 * 用 setTimeout（真实时间）恢复，避免 timeScale<1 时 delayedCall 被同比例拉长。
 */
export function hitStop(scene: Phaser.Scene, durationMs = 60, scale = 0.2): void {
  if (durationMs <= 0 || scale >= 1) {
    return;
  }
  const original = scene.time.timeScale;
  scene.time.timeScale = scale;
  setTimeout(() => {
    scene.time.timeScale = original;
  }, durationMs);
}
