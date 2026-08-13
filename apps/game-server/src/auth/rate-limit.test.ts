import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { MemoryRateLimiter } from "./rate-limit.ts";

describe("限流（M4-01，文档 11.2）", () => {
  let baseUrl: string;
  let server: Server;

  beforeAll(async () => {
    // 不传 rateLimiter：启用默认限流
    const app = createApp({});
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

  it("健康检查不受限流影响", async () => {
    for (let i = 0; i < 200; i++) {
      const res = await fetch(`${baseUrl}/health/live`);
      expect(res.status).toBe(200);
    }
  });

  it("常规 REST 超过阈值后返回 429", async () => {
    // /api/v1 默认 60s 内 120 次；无认证路由的 /api/v1/* 会经过限流但返回其他错误。
    // 用 121 次命中触发 429（前 120 次放行，第 121 次 429）。
    let lastStatus = 0;
    let got429 = false;
    for (let i = 0; i < 130; i++) {
      const res = await fetch(`${baseUrl}/api/v1/nonexistent`, {
        headers: { origin: "http://localhost:5173" },
      });
      lastStatus = res.status;
      if (res.status === 429) {
        got429 = true;
        expect(res.headers.get("retry-after")).toBeTruthy();
        break;
      }
    }
    expect(got429).toBe(true);
    void lastStatus;
  });

  it("不同客户端（IP）独立计数", async () => {
    // 单测无法伪造 IP（本地均 127.0.0.1），此测试验证 limiter 键隔离逻辑：
    // 直接用 MemoryRateLimiter 单测（见下方 describe）。
  });
});

describe("MemoryRateLimiter 键隔离", () => {
  it("不同 key 独立计数", () => {
    const limiter = new MemoryRateLimiter({ "/api/v1": { max: 2, windowMs: 60_000 } });
    expect(limiter.hit("ip-a", "/api/v1/rooms").allowed).toBe(true);
    expect(limiter.hit("ip-a", "/api/v1/rooms").allowed).toBe(true);
    expect(limiter.hit("ip-a", "/api/v1/rooms").allowed).toBe(false); // 超出
    expect(limiter.hit("ip-b", "/api/v1/rooms").allowed).toBe(true); // 独立
  });

  it("同规则同桶：窗口内持续计数", () => {
    const limiter = new MemoryRateLimiter({ "/api/v1": { max: 1, windowMs: 1000 } });
    expect(limiter.hit("ip-a", "/api/v1/x").allowed).toBe(true);
    expect(limiter.hit("ip-a", "/api/v1/x").allowed).toBe(false);
    expect(limiter.hit("ip-a", "/api/v1/y").allowed).toBe(false); // 同一规则同桶
  });

  it("前缀最长匹配：/api/v1/rooms 命中更严规则", () => {
    const limiter = new MemoryRateLimiter({
      "/api/v1/rooms": { max: 1, windowMs: 60_000 },
      "/api/v1": { max: 100, windowMs: 60_000 },
    });
    expect(limiter.hit("ip-a", "/api/v1/rooms").allowed).toBe(true);
    expect(limiter.hit("ip-a", "/api/v1/rooms").allowed).toBe(false);
    expect(limiter.hit("ip-a", "/api/v1/auth").allowed).toBe(true); // 宽松规则
  });
});
