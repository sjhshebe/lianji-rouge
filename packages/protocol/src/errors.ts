/**
 * 稳定错误码（开发文档 7.1）。
 * 客户端分支逻辑只依赖错误码，不解析服务端自然语言文案。
 * 错误码一经发布不得修改或复用，新增时追加到末尾。
 */

export const ERROR_CODES = [
  "ROOM_NOT_FOUND",
  "ROOM_FULL",
  "GAME_ALREADY_STARTED",
  "SESSION_EXPIRED",
  "VERSION_MISMATCH",
  "RATE_LIMITED",
  "INVALID_REQUEST",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** 服务端默认中文文案（可被 detail 补充，客户端不应依赖文案内容）。 */
const ERROR_MESSAGES: Record<ErrorCode, string> = {
  ROOM_NOT_FOUND: "房间不存在或已关闭",
  ROOM_FULL: "房间已满",
  GAME_ALREADY_STARTED: "对局已经开始，无法加入",
  SESSION_EXPIRED: "会话已过期，请刷新页面重新进入",
  VERSION_MISMATCH: "客户端与服务端版本不兼容，请刷新页面",
  RATE_LIMITED: "请求过于频繁，请稍后再试",
  INVALID_REQUEST: "请求参数无效",
};

export function errorMessage(code: ErrorCode): string {
  return ERROR_MESSAGES[code];
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}
