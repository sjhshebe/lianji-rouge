/**
 * 世界场景输入摘要（纯函数，可单测）。
 * 键盘原始状态 → 方向布尔摘要。输入采集在 Phaser（文档 5.4），
 * 本模块只做状态计算，不触碰 Phaser API。
 */

export interface DirectionInput {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

/** 键盘按键映射：Phaser 的 KeyCode → 方向。 */
export const KEY_UP = "W";
export const KEY_DOWN = "S";
export const KEY_LEFT = "A";
export const KEY_RIGHT = "D";

/** 由按键状态表计算方向摘要；未知按键一律忽略。 */
export function computeDirectionInput(
  pressed: ReadonlySet<string>,
  opts: { up?: string; down?: string; left?: string; right?: string } = {},
): DirectionInput {
  const up = opts.up ?? KEY_UP;
  const down = opts.down ?? KEY_DOWN;
  const left = opts.left ?? KEY_LEFT;
  const right = opts.right ?? KEY_RIGHT;
  return {
    up: pressed.has(up),
    down: pressed.has(down),
    left: pressed.has(left),
    right: pressed.has(right),
  };
}

/** 输入是否与上次不同（用于判断是否需要 emit，减少无效事件）。 */
export function inputsEqual(a: DirectionInput, b: DirectionInput): boolean {
  return a.up === b.up && a.down === b.down && a.left === b.left && a.right === b.right;
}
