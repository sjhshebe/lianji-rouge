import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../app.ts";
import { InMemoryAuthStore } from "./in-memory-store.ts";
import { generateSessionToken, hashSessionToken } from "./tokens.ts";

const COOKIE_NAME = "roguelink_session";

function buildApp() {
  const store = new InMemoryAuthStore();
  const app = createApp({
    rateLimiter: null,
    auth: {
      store,
      cookieName: COOKIE_NAME,
      sessionTtlDays: 30,
      secureCookie: false, // 本地 http 测试
      allowedOrigins: ["http://localhost:5173", "http://localhost:8080"],
    },
  });
  return { app, store };
}

function startServer(
  app: ReturnType<typeof createApp>,
): Promise<{ server: Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

describe("游客会话 API（内存存储）", () => {
  let server: Server;
  let baseUrl: string;
  let store: InMemoryAuthStore;

  beforeAll(async () => {
    const built = buildApp();
    store = built.store;
    const started = await startServer(built.app);
    server = started.server;
    baseUrl = started.baseUrl;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  const ORIGIN = { origin: "http://localhost:5173" };

  it("POST /sessions/guest：合法昵称创建会话，返回 201 与身份信息", async () => {
    const res = await fetch(`${baseUrl}/api/v1/sessions/guest`, {
      method: "POST",
      headers: { "content-type": "application/json", ...ORIGIN },
      body: JSON.stringify({ displayName: "守卫" }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { userId: string; displayName: string };
    expect(body.displayName).toBe("守卫");
    expect(body.userId).toBeTruthy();
    // 响应体不得包含令牌
    expect(JSON.stringify(body)).not.toContain("token");
  });

  it("Set-Cookie 属性正确：HttpOnly/SameSite=Lax/Path/Max-Age，无 Secure（非生产）", async () => {
    const res = await fetch(`${baseUrl}/api/v1/sessions/guest`, {
      method: "POST",
      headers: { "content-type": "application/json", ...ORIGIN },
      body: JSON.stringify({ displayName: "游侠" }),
    });
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${COOKIE_NAME}=`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("Max-Age=2592000");
    expect(setCookie).not.toContain("Secure");
  });

  it("GET /me：携带有效 Cookie 恢复身份", async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/sessions/guest`, {
      method: "POST",
      headers: { "content-type": "application/json", ...ORIGIN },
      body: JSON.stringify({ displayName: "守卫" }),
    });
    const cookie = createRes.headers.get("set-cookie")?.split(";")[0];
    expect(cookie).toBeTruthy();

    const meRes = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { cookie: cookie ?? "" },
    });
    expect(meRes.status).toBe(200);
    const me = (await meRes.json()) as { userId: string; displayName: string };
    expect(me.userId).toBeTruthy();
  });

  it("POST /sessions/guest：携带有效 Cookie 时恢复（200）而非新建（201）", async () => {
    const first = await fetch(`${baseUrl}/api/v1/sessions/guest`, {
      method: "POST",
      headers: { "content-type": "application/json", ...ORIGIN },
      body: JSON.stringify({ displayName: "恢复测试" }),
    });
    const cookie = first.headers.get("set-cookie")?.split(";")[0];
    const second = await fetch(`${baseUrl}/api/v1/sessions/guest`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: cookie ?? "", ...ORIGIN },
      body: JSON.stringify({ displayName: "恢复测试" }),
    });
    expect(second.status).toBe(200);
    const body = (await second.json()) as { userId: string };
    expect(body.userId).toBeTruthy();
  });

  it("GET /me：无 Cookie 返回 401 SESSION_EXPIRED", async () => {
    const res = await fetch(`${baseUrl}/api/v1/me`);
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("SESSION_EXPIRED");
  });

  it("GET /me：伪造令牌返回 401（不会命中存储）", async () => {
    const res = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { cookie: `${COOKIE_NAME}=${generateSessionToken()}` },
    });
    expect(res.status).toBe(401);
  });

  it("GET /me：已过期会话返回 401", async () => {
    const user = await store.createGuestUser("过期");
    const token = generateSessionToken();
    await store.createSession({
      userId: user.id,
      tokenHash: hashSessionToken(token),
      expiresAt: new Date(Date.now() - 1000), // 已过期
      createdIpHash: null,
    });
    const res = await fetch(`${baseUrl}/api/v1/me`, {
      headers: { cookie: `${COOKIE_NAME}=${token}` },
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("SESSION_EXPIRED");
  });

  it("非法昵称返回 400 INVALID_REQUEST（Schema 校验）", async () => {
    const res = await fetch(`${baseUrl}/api/v1/sessions/guest`, {
      method: "POST",
      headers: { "content-type": "application/json", ...ORIGIN },
      body: JSON.stringify({ displayName: "" }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("INVALID_REQUEST");
  });

  it("未知字段被拒绝（strict schema）", async () => {
    const res = await fetch(`${baseUrl}/api/v1/sessions/guest`, {
      method: "POST",
      headers: { "content-type": "application/json", ...ORIGIN },
      body: JSON.stringify({ displayName: "守卫", admin: true }),
    });
    expect(res.status).toBe(400);
  });

  it("非 JSON 请求体返回 400（express json 解析失败）", async () => {
    const res = await fetch(`${baseUrl}/api/v1/sessions/guest`, {
      method: "POST",
      headers: { "content-type": "text/plain", ...ORIGIN },
      body: "not-json",
    });
    expect(res.status).toBe(400);
  });

  it("跨域写请求被 Origin 校验拒绝（403）", async () => {
    const res = await fetch(`${baseUrl}/api/v1/sessions/guest`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ displayName: "守卫" }),
    });
    expect(res.status).toBe(403);
  });

  it("安全响应头存在", async () => {
    const res = await fetch(`${baseUrl}/health/live`);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });
});
