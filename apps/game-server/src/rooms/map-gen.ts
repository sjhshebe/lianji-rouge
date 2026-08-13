/**
 * 半随机地图生成（文档 3.9：种子驱动，出生区/Boss 区/通路可达）。
 *
 * 不生成无限迷宫：固定尺寸开放地图 + 按种子摆放预制障碍块。
 * 保证：
 * - 玩家出生区（中心）无障碍；
 * - Boss 区（右侧偏中）无障碍且可达；
 * - 障碍块不阻塞全图（碰撞回退处理见移动层）。
 */

import type { Vec2 } from "@roguelink/movement";

/** 障碍块（轴对齐矩形）。 */
export interface Obstacle {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MapConfig {
  bounds: { x: number; y: number; width: number; height: number };
  /** 出生区（玩家中心点）。 */
  spawn: Vec2;
  /** Boss 区（Boss 出生点）。 */
  bossSpawn: Vec2;
}

/** 默认联机地图尺寸；客户端视口仍保持 1280×720。 */
export const DEFAULT_MAP_BOUNDS = { x: 0, y: 0, width: 3840, height: 2160 } as const;

const BASE_MAP_BOUNDS = { x: 0, y: 0, width: 1280, height: 720 } as const;

/** 预制障碍块定义（x/y 为左上角，相对地图；边界由移动层钳制，不放边缘墙）。 */
const PRIMITIVES: ReadonlyArray<readonly [number, number, number, number]> = [
  [320, 140, 60, 220],
  [900, 360, 60, 220],
  [540, 460, 200, 60],
  [700, 130, 60, 160],
  [240, 470, 60, 160],
  [560, 210, 60, 130],
  [900, 120, 130, 60],
  [240, 90, 130, 60],
  [420, 60, 60, 110],
  [760, 60, 60, 110],
  [1050, 470, 60, 130],
  [150, 300, 70, 60],
];

const SAFE_SPAWN_RADIUS = 70;

/** 种子随机数（mulberry32）。 */
export function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  if (s === 0) {
    s = 0x9e3779b9;
  }
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 圆形与矩形是否重叠（用于出生区/Boss 区校验）。 */
export function circleOverlapsRect(
  center: Vec2,
  radius: number,
  rect: { x: number; y: number; width: number; height: number },
): boolean {
  const cx = Math.max(rect.x, Math.min(center.x, rect.x + rect.width));
  const cy = Math.max(rect.y, Math.min(center.y, rect.y + rect.height));
  const dx = center.x - cx;
  const dy = center.y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

/** 生成半随机地图。返回障碍块（去重/去中心区）与关键区域。 */
export function generateMap(
  seed: number,
  requestedBounds: { x: number; y: number; width: number; height: number } = BASE_MAP_BOUNDS,
): { obstacles: Obstacle[]; config: MapConfig } {
  const rng = createSeededRng(seed);
  const bounds = { ...requestedBounds };
  const scaleX = bounds.width / BASE_MAP_BOUNDS.width;
  const scaleY = bounds.height / BASE_MAP_BOUNDS.height;
  const spawn: Vec2 = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  };
  const bossSpawn: Vec2 = {
    x: bounds.x + bounds.width - 260,
    y: bounds.y + bounds.height / 2,
  };

  // 按种子采样预制块：每块 55% 概率出现，最多 10 块，避开出生区与 Boss 区
  const obstacles: Obstacle[] = [];
  let index = 0;
  for (const [x, y, w, h] of PRIMITIVES) {
    if (obstacles.length >= 10) {
      break;
    }
    if (rng() > 0.55) {
      continue;
    }
    const rect = {
      x: bounds.x + x * scaleX,
      y: bounds.y + y * scaleY,
      width: w * scaleX,
      height: h * scaleY,
    };
    // 避开出生区与 Boss 区（安全半径内不放障碍）
    if (
      circleOverlapsRect(spawn, SAFE_SPAWN_RADIUS, rect) ||
      circleOverlapsRect(bossSpawn, SAFE_SPAWN_RADIUS, rect)
    ) {
      continue;
    }
    obstacles.push({ id: `ob_${index++}`, ...rect });
  }

  return { obstacles, config: { bounds, spawn, bossSpawn } };
}
