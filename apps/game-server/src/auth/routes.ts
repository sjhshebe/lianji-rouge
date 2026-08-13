import { Router, type Request, type Response } from "express";
import { GuestSessionRequestSchema } from "@roguelink/protocol";
import { generateSessionToken, hashIp, hashSessionToken } from "./tokens.ts";
import { resolveSessionUser, type SessionDeps } from "./session.ts";
import type { AuthStore } from "./store.ts";

export interface AuthRouteDeps extends SessionDeps {
  store: AuthStore;
  sessionTtlDays: number;
  /** production 下 Cookie 加 Secure（本地 http 开发不加） */
  secureCookie: boolean;
  logger?: Pick<Console, "info" | "warn" | "error">;
}

const DAY_MS = 86_400_000;

export function createAuthRouter(deps: AuthRouteDeps): Router {
  const { store, cookieName, sessionTtlDays, secureCookie, logger = console } = deps;
  const router = Router();

  const setSessionCookie = (res: Response, token: string): void => {
    const attrs = [
      `${cookieName}=${token}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      `Max-Age=${sessionTtlDays * 86400}`,
      ...(secureCookie ? ["Secure"] : []),
    ];
    res.setHeader("Set-Cookie", attrs.join("; "));
  };

  /** POST /sessions/guest：创建或恢复游客会话（文档 7.1）。 */
  router.post("/sessions/guest", async (req: Request, res: Response) => {
    const parsed = GuestSessionRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: { code: "INVALID_REQUEST", message: "请求参数无效" },
      });
      return;
    }
    const { displayName } = parsed.data;
    try {
      // 恢复：请求已携带有效会话
      const existing = await resolveSessionUser(req, { store, cookieName });
      if (existing) {
        await store.touchUser(existing.userId);
        res.status(200).json({ userId: existing.userId, displayName: existing.displayName });
        return;
      }
      // 创建新游客与会话
      const user = await store.createGuestUser(displayName);
      const token = generateSessionToken();
      await store.createSession({
        userId: user.id,
        tokenHash: hashSessionToken(token),
        expiresAt: new Date(Date.now() + sessionTtlDays * DAY_MS),
        createdIpHash: hashIp(req.ip ?? "unknown"),
      });
      setSessionCookie(res, token);
      res.status(201).json({ userId: user.id, displayName: user.displayName });
    } catch (err) {
      logger.error("[auth] create guest session failed", err);
      res.status(500).json({
        error: { code: "INVALID_REQUEST", message: "服务器内部错误" },
      });
    }
  });

  /** GET /me：获取当前身份（文档 7.1）。 */
  router.get("/me", async (req: Request, res: Response) => {
    try {
      const user = await resolveSessionUser(req, { store, cookieName });
      if (!user) {
        res.status(401).json({
          error: { code: "SESSION_EXPIRED", message: "会话已过期，请重新进入" },
        });
        return;
      }
      await store.touchUser(user.userId);
      res.status(200).json({ userId: user.userId, displayName: user.displayName });
    } catch (err) {
      logger.error("[auth] get me failed", err);
      res.status(500).json({
        error: { code: "INVALID_REQUEST", message: "服务器内部错误" },
      });
    }
  });

  return router;
}
