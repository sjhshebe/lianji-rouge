import type { NextFunction, Request, RequestHandler, Response } from "express";

/** 基础安全响应头（开发文档 11.1）。CSP 等由后续任务卡按需强化。 */
export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  next();
}

export function securityHeadersHandler(): RequestHandler {
  return securityHeaders;
}
