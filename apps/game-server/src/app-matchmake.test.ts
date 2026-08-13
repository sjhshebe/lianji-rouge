/**
 * matchmake 路由的 solo 快捷流程（文档 3.5 单人模式）。
 *
 * mock @colyseus/core 的 matchMaker，验证：
 * - 仅 create 携带 solo=true 时注入匿名游客 _seatAuth 与单人房间配置；
 * - 未携带 solo 时行为不变（不注入座位身份，正式流程仍走 REST 建房 + 座位）；
 * - joinById 仍强制消费座位凭证（不受 solo 逻辑影响）。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "./app.ts";

const fake = vi.hoisted(() => ({
  create: vi.fn(),
  joinOrCreate: vi.fn(),
  join: vi.fn(),
  joinById: vi.fn(),
  reconnect: vi.fn(),
}));

vi.mock("@colyseus/core", () => ({
  matchMaker: fake,
}));

describe("matchmake 路由 solo 快捷流程", () => {
  let server: Server;
  let baseUrl: string;

  beforeEach(() => {
    vi.clearAllMocks();
    for (const fn of [fake.create, fake.joinOrCreate, fake.join, fake.joinById, fake.reconnect]) {
      fn.mockResolvedValue({
        name: "lobby",
        roomId: "room-1",
        sessionId: "sess-1",
        processId: "p1",
      });
    }
  });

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

  it("create + solo=true 注入匿名游客身份与单人房间配置", async () => {
    const res = await fetch(`${baseUrl}/matchmake/create/lobby`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ solo: true, displayName: "独行者" }),
    });
    expect(res.status).toBe(200);
    expect(fake.create).toHaveBeenCalledTimes(1);
    const [, options] = fake.create.mock.calls[0] as [string, Record<string, unknown>];
    expect(options.maxPlayers).toBe(1);
    expect(options.solo).toBeUndefined();
    const auth = options._seatAuth as { userId: string; displayName: string };
    expect(auth.userId).toMatch(/^solo-/);
    expect(auth.displayName).toBe("独行者");
    expect(options.seatRegistry).toBeDefined();
    expect(options.privateRoom).toBe(true);
  });

  it("create 不带 solo 时不注入匿名身份（正式流程不受影响）", async () => {
    const res = await fetch(`${baseUrl}/matchmake/create/lobby`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const [, options] = fake.create.mock.calls[0] as [string, Record<string, unknown>];
    expect(options._seatAuth).toBeUndefined();
  });

  it("joinOrCreate/join + solo=true 被拒绝，不能进入已有私人房间", async () => {
    const res = await fetch(`${baseUrl}/matchmake/joinOrCreate/lobby`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ solo: true }),
    });
    expect(res.status).toBe(400);
    expect(fake.joinOrCreate).not.toHaveBeenCalled();

    const joinRes = await fetch(`${baseUrl}/matchmake/join/lobby`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ solo: true }),
    });
    expect(joinRes.status).toBe(400);
    expect(fake.join).not.toHaveBeenCalled();
  });

  it("清除客户端伪造的服务端认证和房间配置字段", async () => {
    const res = await fetch(`${baseUrl}/matchmake/create/lobby`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        _seatAuth: { userId: "attacker", displayName: "attacker" },
        seatRegistry: "forged",
        maxPlayers: 1,
        privateRoom: false,
        code: "HIJACK",
        runStore: { save: "forged" },
        idleTimeoutMs: 1,
        unknown: "drop-me",
      }),
    });
    expect(res.status).toBe(200);
    const [, options] = fake.create.mock.calls[0] as [string, Record<string, unknown>];
    expect(options._seatAuth).toBeUndefined();
    expect(options.seatRegistry).toBeUndefined();
    expect(options.maxPlayers).toBeUndefined();
    expect(options.privateRoom).toBeUndefined();
    expect(options.code).toBeUndefined();
    expect(options.runStore).toBeUndefined();
    expect(options.idleTimeoutMs).toBeUndefined();
    expect(options.unknown).toBeUndefined();
  });

  it("reconnect 只转发非空重连令牌", async () => {
    const res = await fetch(`${baseUrl}/matchmake/reconnect/ABC123`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        reconnectionToken: "ABC123:token",
        code: "HIJACK",
        privateRoom: false,
      }),
    });
    expect(res.status).toBe(200);
    expect(fake.reconnect).toHaveBeenCalledWith(
      "ABC123",
      { reconnectionToken: "ABC123:token" },
      expect.any(Object),
    );

    const empty = await fetch(`${baseUrl}/matchmake/reconnect/ABC123`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reconnectionToken: "" }),
    });
    expect(empty.status).toBe(400);
    expect(fake.reconnect).toHaveBeenCalledTimes(1);
  });

  it("joinById 仍要求座位凭证（solo 不影响正式流程）", async () => {
    const res = await fetch(`${baseUrl}/matchmake/joinById/ABC123`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ solo: true }),
    });
    expect(res.status).toBe(400);
    expect(fake.joinById).not.toHaveBeenCalled();
  });

  it("非法 method 返回 404", async () => {
    const res = await fetch(`${baseUrl}/matchmake/nope/lobby`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(404);
  });
});
