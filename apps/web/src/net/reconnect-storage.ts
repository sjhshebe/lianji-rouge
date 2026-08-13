/**
 * 重连令牌的本地存储（任务卡 M1-08）。
 *
 * 令牌只存 sessionStorage（随标签页生命周期），绝不写入 URL、日志或源码，
 * 避免令牌被复制/泄露（文档 11.1）。页面刷新后同一标签页可从 sessionStorage
 * 恢复令牌并重连，跨标签页不共享（新标签页需重新走座位流程）。
 */

export interface StoredReconnectState {
  /** 房间码（大写）。 */
  roomCode: string;
  /** 用户 ID，重连前校验归属，防止误连他人房间。 */
  userId: string;
  /** Colyseus 重连令牌（格式 `${roomId}:${token}`，由客户端 SDK 生成）。 */
  reconnectionToken: string;
}

const STORAGE_KEY = "roguelink:reconnect";

function isStoredReconnectState(value: unknown): value is StoredReconnectState {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const o = value as Record<string, unknown>;
  return (
    typeof o.roomCode === "string" &&
    o.roomCode.length > 0 &&
    typeof o.userId === "string" &&
    typeof o.reconnectionToken === "string" &&
    o.reconnectionToken.length > 0
  );
}

/** 保存重连状态（sessionStorage 不可用时静默降级）。 */
export function saveReconnectState(state: StoredReconnectState): void {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 隐私模式 / 存储被禁用：忽略，重连能力退化为不可用
  }
}

/** 读取并校验重连状态；不存在或损坏返回 null。 */
export function loadReconnectState(): StoredReconnectState | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    return isStoredReconnectState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** 清除重连状态（主动离开或令牌失效时调用）。 */
export function clearReconnectState(): void {
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // 忽略
  }
}
