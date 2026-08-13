import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../app.ts";
import { InMemoryAuthStore } from "../auth/in-memory-store.ts";
import { SeatRegistry } from "./seat-registry.ts";

const COOKIE_NAME = "roguelink_session";
const ORIGIN = { origin: "http://localhost:5173" };

describe("房间 REST API", () => {
  let server: Server;
  let baseUrl: string;
  let store: InMemoryAuthStore;
  let seatRegistry: SeatRegistry;

  beforeAll(async () => {
    store = new InMemoryAuthStore();
    seatRegistry = new SeatRegistry();
    const app = createApp({
      rateLimiter: null,
      auth: {
        store,
        cookieName: COOKIE_NAME,
        sessionTtlDays: 30,
        secureCookie: false,
        allowedOrigins: ["http://localhost:5173", "http://localhost:8080"],
      },
      rooms: {
        seatRegistry,
        session: { store, cookieName: COOKIE_NAME },
        createMatchRoomInstance: async () => undefined,
      },
    });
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

  async function login(displayName: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/v1/sessions/guest`, {
      method: "POST",
      headers: { "content-type": "application/json", ...ORIGIN },
      body: JSON.stringify({ displayName }),
    });
    const cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
    return cookie;
  }

  it("未登录创建房间返回 401 SESSION_EXPIRED", async () => {
    const res = await fetch(`${baseUrl}/api/v1/rooms`, {
      method: "POST",
      headers: { "content-type": "application/json", ...ORIGIN },
      body: "{}",
    });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("SESSION_EXPIRED");
  });

  it("登录后创建房间返回 201 与房间码", async () => {
    const cookie = await login("房主");
    const res = await fetch(`${baseUrl}/api/v1/rooms`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, ...ORIGIN },
      body: "{}",
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { code: string };
    expect(body.code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
  });

  it("查询存在的房间返回可加入信息（不含成员隐私）", async () => {
    const cookie = await login("房主2");
    const created = (await (
      await fetch(`${baseUrl}/api/v1/rooms`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie, ...ORIGIN },
        body: "{}",
      })
    ).json()) as { code: string };

    const res = await fetch(`${baseUrl}/api/v1/rooms/${created.code}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      code: string;
      phase: string;
      playerCount: number;
      maxPlayers: number;
      members?: unknown;
    };
    expect(body.code).toBe(created.code);
    expect(body.phase).toBe("LOBBY");
    expect(body.playerCount).toBe(0);
    expect(body.maxPlayers).toBe(4);
    expect(body.members).toBeUndefined();
  });

  it("查询不存在的房间返回 404 ROOM_NOT_FOUND", async () => {
    const res = await fetch(`${baseUrl}/api/v1/rooms/ZZZZZZ`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("ROOM_NOT_FOUND");
  });

  it("申请座位：返回凭证；同用户重复申请被拒", async () => {
    const cookie = await login("玩家甲");
    const created = (await (
      await fetch(`${baseUrl}/api/v1/rooms`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie, ...ORIGIN },
        body: "{}",
      })
    ).json()) as { code: string };

    const first = await fetch(`${baseUrl}/api/v1/rooms/${created.code}/reservations`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, ...ORIGIN },
      body: "{}",
    });
    expect(first.status).toBe(201);
    const token = (await first.json()) as { reservationToken: string };
    expect(token.reservationToken.length).toBeGreaterThan(20);

    const second = await fetch(`${baseUrl}/api/v1/rooms/${created.code}/reservations`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, ...ORIGIN },
      body: "{}",
    });
    expect(second.status).toBe(403);
  });

  it("房间不存在时申请座位返回 404", async () => {
    const cookie = await login("玩家乙");
    const res = await fetch(`${baseUrl}/api/v1/rooms/XXXXXX/reservations`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, ...ORIGIN },
      body: "{}",
    });
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("ROOM_NOT_FOUND");
  });
});
