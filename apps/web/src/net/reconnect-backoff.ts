/**
 * 断线退避重连延迟计算（任务卡 M1-08）。
 *
 * 退避序列 0.5 / 1 / 2 / 4 / 5 秒，叠加 ±20% 抖动以打散重连风暴；
 * 序列耗尽后保持最后值（5 秒）持续重试，直到网络层按宽限期（60 秒）
 * 或不可恢复错误决定放弃。纯函数，无副作用，便于单测。
 */

/** 默认退避序列（毫秒）。 */
export const BACKOFF_DELAYS_MS = [500, 1000, 2000, 4000, 5000] as const;

export interface BackoffOptions {
  /** 退避序列，默认 0.5/1/2/4/5 秒。 */
  delays?: readonly number[];
  /** 抖动比例（0–1），默认 0.2（±20%）。 */
  jitterRatio?: number;
  /** 随机数源（0–1），便于测试注入确定性。 */
  random?: () => number;
}

/**
 * 计算第 attempt 次重试（从 0 起）的延迟毫秒数。
 * attempt 为负时按 0 处理；超过序列长度后保持最后一个值。
 * 始终返回非负整数。
 */
export function nextBackoffDelay(attempt: number, options: BackoffOptions = {}): number {
  const { delays = BACKOFF_DELAYS_MS, jitterRatio = 0.2, random = Math.random } = options;
  const n = Math.max(0, Math.floor(attempt));
  const base = delays[Math.min(n, delays.length - 1)] ?? 500;
  const jitter = (random() * 2 - 1) * jitterRatio * base;
  return Math.max(0, Math.round(base + jitter));
}
