/**
 * 内存限流（M4-01，文档 11.2）。
 *
 * 按 滑动窗口 + 桶 计数，按路径分级：
 * - REST 常规（/api/v1/*）：宽松
 * - 建房 / 入房（敏感资源）：较严
 * - 健康检查：不限
 * 生产多实例阶段可替换为 Redis（文档 8.1：分布式限流放 Redis）。
 */

import type { NextFunction, Request, RequestHandler, Response } from "express";

export interface RateLimitConfig {
  /** 窗口内最大请求数。 */
  max: number;
  /** 窗口时长（毫秒）。 */
  windowMs: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

export class MemoryRateLimiter {
  private buckets = new Map<string, Bucket>();

  constructor(private readonly limits: Record<string, RateLimitConfig>) {}

  /** 返回是否放行；规则未命中时按放行处理。 */
  hit(key: string, path: string): { allowed: boolean; retryAfterSec: number } {
    const match = this.matchRule(path);
    if (!match) {
      return { allowed: true, retryAfterSec: 0 };
    }
    const now = Date.now();
    const bucketKey = `${match.prefix}:${key}`;
    const bucket = this.buckets.get(bucketKey);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(bucketKey, { count: 1, resetAt: now + match.rule.windowMs });
      return { allowed: true, retryAfterSec: 0 };
    }
    bucket.count += 1;
    if (bucket.count > match.rule.max) {
      return { allowed: false, retryAfterSec: Math.ceil((bucket.resetAt - now) / 1000) };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  private matchRule(path: string): { prefix: string; rule: RateLimitConfig } | undefined {
    // 按前缀最长匹配
    let best: { prefix: string; rule: RateLimitConfig; len: number } | undefined;
    for (const [prefix, rule] of Object.entries(this.limits)) {
      if (path.startsWith(prefix) && (!best || prefix.length > best.len)) {
        best = { prefix, rule, len: prefix.length };
      }
    }
    return best ? { prefix: best.prefix, rule: best.rule } : undefined;
  }

  /** 定期清理过期桶（防内存增长；由调用方定时触发）。 */
  prune(): void {
    const now = Date.now();
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
      }
    }
  }
}

/** 默认限流规则（文档 11.2：REST/建房/入房分级）。 */
export const DEFAULT_LIMITS: Record<string, RateLimitConfig> = {
  // 健康检查不限（前置在 app 装配中排除）
  "/api/v1/rooms": { max: 10, windowMs: 60_000 }, // 建房敏感：60s 内 10 次
  "/api/v1": { max: 120, windowMs: 60_000 }, // 常规 REST：60s 内 120 次
};

export interface RateLimitMiddlewareOptions {
  limiter?: MemoryRateLimiter;
  /** 客户端标识提取：优先 IP，可扩展 userId。 */
  getKey?: (req: Request) => string;
}

/** Express 中间件工厂。 */
export function createRateLimitMiddleware(opts: RateLimitMiddlewareOptions = {}): RequestHandler {
  const limiter = opts.limiter ?? new MemoryRateLimiter(DEFAULT_LIMITS);
  const getKey = opts.getKey ?? ((req: Request) => req.ip ?? "unknown");

  return (req: Request, res: Response, next: NextFunction): void => {
    // 健康检查不参与限流
    if (req.path.startsWith("/health")) {
      next();
      return;
    }
    const result = limiter.hit(getKey(req), req.path);
    if (!result.allowed) {
      res.setHeader("Retry-After", String(result.retryAfterSec));
      res.status(429).json({ error: { code: "RATE_LIMITED", message: "请求过于频繁" } });
      return;
    }
    next();
  };
}

/** 定时清理（返回 unref 的 interval，测试可关闭）。 */
export function startPruning(limiter: MemoryRateLimiter, intervalMs = 60_000): NodeJS.Timeout {
  const timer = setInterval(() => limiter.prune(), intervalMs);
  timer.unref?.();
  return timer;
}
