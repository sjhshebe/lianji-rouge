import type { NextFunction, Request, RequestHandler, Response } from "express";

/**
 * 基础安全响应头（开发文档 11.1）。
 * M4-01：补充 CSP 与 HSTS（HTTPS 环境生效）。
 */
export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  // CSP：仅允许同源资源；前端资源经同源加载，不依赖外部 CDN（M4-01）
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "connect-src 'self' ws: wss:",
      "font-src 'self' data:",
      "object-src 'none'",
      "frame-ancestors 'none'",
    ].join("; "),
  );
  // HSTS：仅当请求为 HTTPS 时下发（本地 http 开发不强制跳转）
  if (req.secure || req.headers["x-forwarded-proto"] === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
}

export function securityHeadersHandler(): RequestHandler {
  return securityHeaders;
}
