import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "./app.ts";

describe("createApp 健康检查端点", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = createApp({ rateLimiter: null });
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("GET /health/live 返回 200 与 status=ok", async () => {
    const res = await fetch(`${baseUrl}/health/live`);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ status: "ok" });
  });

  it("GET /health/ready 在无检查项时返回 200 与空检查列表", async () => {
    const res = await fetch(`${baseUrl}/health/ready`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; checks: unknown[] };
    expect(body.status).toBe("ok");
    expect(body.checks).toEqual([]);
  });

  it("GET /health/ready 存在失败检查项时返回 503", async () => {
    const failingApp = createApp({
      checks: () => [{ name: "database", status: "failed" as const, detail: "unreachable" }],
    });
    const failingServer = createServer(failingApp);
    await new Promise<void>((resolve) => failingServer.listen(0, "127.0.0.1", resolve));
    const { port } = failingServer.address() as AddressInfo;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health/ready`);
      expect(res.status).toBe(503);
      const body = (await res.json()) as { status: string; checks: Array<{ name: string }> };
      expect(body.status).toBe("not_ready");
      expect(body.checks[0]?.name).toBe("database");
    } finally {
      await new Promise<void>((resolve, reject) => {
        failingServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it("未知路径返回 404 JSON", async () => {
    const res = await fetch(`${baseUrl}/no-such-route`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("INVALID_REQUEST");
  });

  it("响应不泄露 x-powered-by 头", async () => {
    const res = await fetch(`${baseUrl}/health/live`);
    expect(res.headers.get("x-powered-by")).toBeNull();
  });

  it("安全响应头：CSP / X-Frame / nosniff（文档 11.1）", async () => {
    const res = await fetch(`${baseUrl}/health/live`);
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("HSTS：本地 http 请求不下发（生产 HTTPS 才启用）", async () => {
    const res = await fetch(`${baseUrl}/health/live`);
    expect(res.headers.get("strict-transport-security")).toBeNull();
  });
});
