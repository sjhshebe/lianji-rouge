import type { Request } from "express";
import type { AuthStore } from "./store.ts";
import { parseCookies } from "./cookies.ts";
import { hashSessionToken, isValidTokenFormat } from "./tokens.ts";

export interface SessionDeps {
  store: AuthStore;
  cookieName: string;
}

/** 从请求解析当前会话用户；无有效会话返回 null。 */
export async function resolveSessionUser(
  req: Request,
  deps: SessionDeps,
): Promise<{ userId: string; displayName: string } | null> {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[deps.cookieName];
  if (!isValidTokenFormat(token)) {
    return null;
  }
  const session = await deps.store.getSessionByTokenHash(hashSessionToken(token));
  if (!session || session.revokedAt !== null || session.expiresAt.getTime() <= Date.now()) {
    return null;
  }
  const user = await deps.store.getUserById(session.userId);
  return user ? { userId: user.id, displayName: user.displayName } : null;
}
