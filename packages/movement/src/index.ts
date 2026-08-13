/**
 * @roguelink/movement — 共享基础运动数学（M1-06）。
 *
 * 服务端权威移动的核心纯函数：
 * - 移动向量归一化（斜向移动不加速，文档 6.2）；
 * - 速度 × 时间步 → 位移（拒绝 NaN/Infinity，文档 6.2）；
 * - 速度上限（文档 3.4：伤害与移动设置上下限，防构筑溢出）；
 * - 圆形实体与矩形世界边界的碰撞钳制（文档 6.6 首版圆形/AABB）。
 *
 * 本包不含任何网络/权威状态，仅提供可复现、可单测的数学。
 */

/** 默认玩家移动速度（px/s，开发文档 3.4）。 */
export const DEFAULT_PLAYER_SPEED = 220;

/** 移动速度上限（px/s），防止构筑或非法输入导致超速（文档 3.4/6.2）。 */
export const MAX_PLAYER_SPEED = 500;

/** 二维向量。 */
export interface Vec2 {
  x: number;
  y: number;
}

/** 圆形实体：中心点 + 半径（文档 6.6 首版圆形碰撞）。 */
export interface Circle {
  x: number;
  y: number;
  radius: number;
}

/** 矩形边界（AABB）：左上角 + 宽高。 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 规范化移动向量。
 * - 拒绝 NaN/Infinity，返回零向量；
 * - 斜向移动（|v|≈√2）归一化到单位长度，保证任意方向速度一致（文档 6.2）；
 * - 长度超过 1 的向量（非法超范围输入）也归一化，而不是直接使用。
 * @returns 长度 ≤ 1 的向量；输入非法或零向量时返回 {x:0,y:0}。
 */
export function normalizeMovement(x: number, y: number): Vec2 {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return { x: 0, y: 0 };
  }
  const len = Math.hypot(x, y);
  if (len === 0 || len <= 1) {
    return { x, y };
  }
  return { x: x / len, y: y / len };
}

/**
 * 计算单个时间步的位移。
 * @param inputX 归一化前输入分量（服务端校验后 ∈ [-1,1]）
 * @param inputY 归一化前输入分量
 * @param speed 玩家速度（px/s）
 * @param dtMs 时间步（ms）
 * @returns {dx, dy} 位移像素；输入非有限、速度非法或 dt 非有限时返回零位移。
 */
export function computeMoveDelta(
  inputX: number,
  inputY: number,
  speed: number,
  dtMs: number,
): { dx: number; dy: number } {
  if (
    !Number.isFinite(inputX) ||
    !Number.isFinite(inputY) ||
    !Number.isFinite(speed) ||
    !Number.isFinite(dtMs)
  ) {
    return { dx: 0, dy: 0 };
  }
  const clampedSpeed = Math.min(Math.max(speed, 0), MAX_PLAYER_SPEED);
  if (dtMs < 0) {
    return { dx: 0, dy: 0 };
  }
  const dir = normalizeMovement(inputX, inputY);
  const dist = (clampedSpeed * dtMs) / 1000;
  return { dx: dir.x * dist, dy: dir.y * dist };
}

/**
 * 计算新位置，并把圆形实体钳制在矩形边界内（文档 6.6 首版边界碰撞）。
 * 位置非有限时返回 {x:0,y:0}，防止 NaN 污染权威状态（文档 6.2）。
 * @param radius 实体半径（用于边界钳制）。
 */
export function moveAndClamp(
  position: Vec2,
  dx: number,
  dy: number,
  bounds: Rect,
  radius = 0,
): Vec2 {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) {
    return { x: 0, y: 0 };
  }
  const x = position.x + (Number.isFinite(dx) ? dx : 0);
  const y = position.y + (Number.isFinite(dy) ? dy : 0);
  return clampToRect({ x, y, radius }, bounds);
}

/**
 * 把圆形实体钳制在矩形边界内：实体中心至少距离边界 radius 像素。
 * 空边界（宽高 ≤ 0）视为非法，返回 {x:0,y:0}。
 */
export function clampToRect(circle: Circle, bounds: Rect): Vec2 {
  if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) {
    return { x: 0, y: 0 };
  }
  if (!(bounds.width > 0) || !(bounds.height > 0) || !(circle.radius > 0)) {
    return { x: 0, y: 0 };
  }
  const minX = bounds.x + circle.radius;
  const maxX = bounds.x + bounds.width - circle.radius;
  const minY = bounds.y + circle.radius;
  const maxY = bounds.y + bounds.height - circle.radius;

  // 边界比实体直径还小时无法合法放置，回退到边界中心
  if (maxX < minX) {
    return { x: bounds.x + bounds.width / 2, y: clamp(circle.y, minY, maxY) };
  }
  if (maxY < minY) {
    return { x: clamp(circle.x, minX, maxX), y: bounds.y + bounds.height / 2 };
  }
  return { x: clamp(circle.x, minX, maxX), y: clamp(circle.y, minY, maxY) };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}
