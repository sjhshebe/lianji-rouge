import type { NextFunction, Request, RequestHandler, Response } from "express";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** 从 Referer 提取 origin（scheme://host[:port]）。 */
function originFromReferer(referer: string | undefined): string | undefined {
  if (!referer) {
    return undefined;
  }
  try {
    const url = new URL(referer);
    return url.origin;
  } catch {
    return undefined;
  }
}

/**
 * 写请求 Origin 校验（CSRF 防护，开发文档 11.1）。
 * - 仅对写方法（POST/PUT/PATCH/DELETE）生效；
 * - 必须携带 Origin 或 Referer，且来源必须命中白名单；
 * - 校验失败返回 403。
 */
export function originGuard(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!WRITE_METHODS.has(req.method)) {
      next();
      return;
    }
    const origin = req.headers.origin ?? originFromReferer(req.headers.referer);
    if (!origin || !allowed.has(origin)) {
      res.status(403).json({
        error: { code: "INVALID_REQUEST", message: "请求来源不被允许" },
      });
      return;
    }
    next();
  };
}
