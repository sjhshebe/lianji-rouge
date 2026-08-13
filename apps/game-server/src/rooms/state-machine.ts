import { ROOM_PHASES, type RoomPhase } from "./schema.ts";

/**
 * 房间状态机（开发文档 6.1）：
 * LOBBY → LOADING → IN_GAME → SETTLING → CLOSED。
 * 阶段转换只能由服务端执行（房间逻辑内部调用），客户端无权限触发。
 */
const ALLOWED_TRANSITIONS: Record<RoomPhase, readonly RoomPhase[]> = {
  LOBBY: ["LOADING", "CLOSED"],
  LOADING: ["IN_GAME", "CLOSED"],
  IN_GAME: ["SETTLING", "CLOSED"],
  SETTLING: ["CLOSED"],
  CLOSED: [],
};

export class IllegalTransitionError extends Error {
  constructor(from: RoomPhase, to: RoomPhase) {
    super(`illegal room phase transition: ${from} -> ${to}`);
    this.name = "IllegalTransitionError";
  }
}

export function canTransition(from: RoomPhase, to: RoomPhase): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

/** 校验阶段转换；非法转换抛出 IllegalTransitionError。 */
export function assertTransition(from: RoomPhase, to: RoomPhase): void {
  if (!canTransition(from, to)) {
    throw new IllegalTransitionError(from, to);
  }
}

/** 全部合法阶段（供外部遍历/校验输入）。 */
export { ROOM_PHASES };
export type { RoomPhase };
