/**
 * 延迟探测端到端验证（不依赖数据库）。
 *
 * 走通：建房 → 入房 → 客户端发 client.ping → 服务端回 server.pong → 客户端计算 RTT。
 * 前提：已构建 game-server（pnpm build）。
 * 用法：node apps/game-server/scripts/ping-flow.mjs
 */
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { createApp } from "../dist/app.js";
import { createGameServer } from "../dist/game-server.js";
import { SeatRegistry } from "../dist/rooms/seat-registry.js";
import { InMemoryAuthStore } from "../dist/auth/in-memory-store.js";

const require = createRequire(import.meta.url);
const { Client } = require("../../web/node_modules/colyseus.js/build/cjs/index.js");

const PORT = 3905;
const BASE = `http://127.0.0.1:${PORT}`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postJson(path, body, cookie) {
  const headers = { "content-type": "application/json", origin: "http://localhost:5173" };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const seatRegistry = new SeatRegistry();
const store = new InMemoryAuthStore();
const gameHandle = createGameServer({ seatRegistry });
const app = createApp({
  auth: {
    store,
    cookieName: "e2e_session",
    sessionTtlDays: 1,
    secureCookie: false,
    allowedOrigins: ["http://localhost:5173"],
  },
  rooms: {
    seatRegistry,
    session: { store, cookieName: "e2e_session" },
    createMatchRoomInstance: gameHandle.createMatchRoomInstance,
  },
});
const server = createServer(app);
await gameHandle.gameServer.attach({ transport: gameHandle.transport });
gameHandle.transport.attachToServer(server);
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
console.log(`✓ 服务端启动：${BASE}`);

try {
  const login = await fetch(`${BASE}/api/v1/sessions/guest`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:5173" },
    body: JSON.stringify({ displayName: "延迟验证玩家" }),
  });
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  const created = await postJson("/api/v1/rooms", {}, cookie);
  const code = created.body.code;
  const seat = await postJson(`/api/v1/rooms/${code}/reservations`, {}, cookie);
  const seatToken = seat.body.reservationToken;

  const client = new Client(BASE);
  const room = await client.joinById(code, { seatToken });
  console.log(`✓ joinById 成功：${code}`);

  // 手动发 5 次 ping，测量往返
  const samples = [];
  room.onMessage("server.pong", (msg) => {
    const rtt = Date.now() - msg.ts;
    samples.push(rtt);
  });
  for (let i = 0; i < 5; i++) {
    room.send("client.ping", { ts: Date.now() });
    await sleep(80);
  }
  if (samples.length !== 5) {
    throw new Error(`应收到 5 次 pong，实际 ${samples.length}`);
  }
  for (const rtt of samples) {
    if (!(rtt >= 0 && rtt < 10_000)) {
      throw new Error(`RTT 异常：${rtt}`);
    }
  }
  console.log(`✓ 延迟探测正常：RTT 样本=${samples.join(", ")}ms`);

  console.log("延迟探测 E2E 全部通过 ✅");
} catch (err) {
  console.error("✗ 延迟探测 E2E 失败：", err?.stack ?? err);
  process.exitCode = 1;
} finally {
  server.close();
  await sleep(100);
  process.exit(process.exitCode ?? 0);
}
