/**
 * 结构化日志（M4-01，文档 11.1：日志无令牌/Cookie）。
 *
 * - 使用 pino 输出 JSON 结构化日志；
 * - 生产环境（NODE_ENV=production）输出 JSON；开发/测试输出人类可读（pino-pretty 不在依赖内，
 *   退化为 pino 默认 JSON 亦可读，这里保留可切换）。
 * - 关键约定：任何日志字段不得包含会话令牌、Cookie 原文或密码。
 */

import { pino, type Logger } from "pino";

export type AppLogger = Logger;

/** 创建结构化 logger。禁止把令牌/Cookie 写入日志（见 docs 11.1）。 */
export function createLogger(nodeEnv: string | undefined): AppLogger {
  const level = nodeEnv === "test" ? "silent" : nodeEnv === "production" ? "info" : "debug";
  return pino({
    level,
    base: undefined, // 不输出 pid/hostname 等冗余字段
    redact: {
      paths: [
        "req.headers.cookie",
        "req.headers.authorization",
        "*.token",
        "*.tokenHash",
        "*.password",
      ],
      censor: "[REDACTED]",
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}

/** 便捷：请求日志中间件（记录 method/path/status/耗时，不含敏感头）。 */
export function createRequestLoggerMiddleware(logger: AppLogger) {
  return function requestLogger(
    req: { method: string; url: string; ip?: string },
    res: { on: (event: string, cb: () => void) => void; statusCode: number },
    next: () => void,
  ): void {
    const startedAt = Date.now();
    res.on("finish", () => {
      logger.info(
        {
          method: req.method,
          url: req.url,
          status: res.statusCode,
          durationMs: Date.now() - startedAt,
          ip: req.ip,
        },
        "http_request",
      );
    });
    next();
  };
}
