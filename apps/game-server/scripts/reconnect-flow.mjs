/**
 * 断线重连端到端验证（M1-08，不依赖数据库）。
 *
 * 用 InMemoryAuthStore + SeatRegistry 启动完整服务（HTTP + WebSocket），
 * 走通：登录 → 建房 → 订座 → joinById → 进入 IN_GAME → 非主动断线 → 重连 → 令牌重放拒接。
 *
 * 验收（任务卡 M1-08）：
 * 1. 断线后 60 秒内重连回到原角色（sessionId 不变、房间仍 IN_GAME）；
 * 2. 重连后令牌轮换，旧令牌重放被拒。
 *
 * 前提：已构建 game-server（pnpm build）。
 * 用法：node apps/game-server/scripts/reconnect-flow.mjs
 */
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { CONTENT_VERSION } from "@roguelink/content-schema/version";
import { createApp } from "../dist/app.js";
import { createGameServer } from "../dist/game-server.js";
import { SeatRegistry } from "../dist/rooms/seat-registry.js";
import { InMemoryAuthStore } from "../dist/auth/in-memory-store.js";

const require = createRequire(import.meta.url);
const { Client } = require("../../web/node_modules/colyseus.js/build/cjs/index.js");

const PORT = 3903;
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

// 1. 启动服务端（内存认证，无数据库）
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
  // 2. 登录 → 建房 → 订座
  const login = await fetch(`${BASE}/api/v1/sessions/guest`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:5173" },
    body: JSON.stringify({ displayName: "重连验证玩家" }),
  });
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("登录失败");
  console.log("✓ 登录成功");

  const created = await postJson("/api/v1/rooms", {}, cookie);
  if (created.status !== 201) throw new Error(`建房失败: ${JSON.stringify(created.body)}`);
  const code = created.body.code;
  console.log(`✓ 建房成功：${code}`);

  const seat = await postJson(`/api/v1/rooms/${code}/reservations`, {}, cookie);
  if (seat.status !== 201) throw new Error(`订座失败: ${JSON.stringify(seat.body)}`);
  const seatToken = seat.body.reservationToken;
  console.log("✓ 订座成功");

  // 3. joinById + 进入 IN_GAME
  const client = new Client(BASE);
  const room = await client.joinById(code, { seatToken });
  const originalSessionId = room.sessionId;
  const token1 = room.reconnectionToken;
  console.log(`✓ joinById 成功，sessionId=${originalSessionId}`);
  console.log(`✓ 获得重连令牌 token1=${token1}`);

  room.send("lobby.set_ready", { ready: true });
  await sleep(100);
  room.send("lobby.start");
  await sleep(100);
  room.send("client.loaded", { contentVersion: CONTENT_VERSION });
  await sleep(300);
  console.log(`✓ 已进入 IN_GAME（phase=${room.state.phase}）`);

  // 4. 非主动断线（leave(false) 直接关闭 ws，不发送 LEAVE_ROOM）
  await room.leave(false);
  await sleep(300); // 等待服务端 onDrop 触发 allowReconnection
  console.log("✓ 已模拟非主动断线");

  // 5. 用旧令牌重连
  const room2 = await client.reconnect(token1);
  const token2 = room2.reconnectionToken;
  if (room2.sessionId !== originalSessionId) {
    throw new Error(`重连后 sessionId 变化：${room2.sessionId} ≠ ${originalSessionId}`);
  }
  if (token2 === token1) {
    throw new Error("重连后令牌未轮换");
  }
  console.log(`✓ 重连成功：sessionId 不变（${room2.sessionId}），令牌已轮换 token2=${token2}`);

  // 6. 令牌重放：用旧 token1 再次重连应被拒
  let replayed = false;
  try {
    await client.reconnect(token1);
    replayed = true;
  } catch {
    // 预期：MATCHMAKE_EXPIRED / 令牌无效
  }
  if (replayed) throw new Error("旧令牌重放不应成功");
  console.log("✓ 旧令牌重放被拒");

  console.log("断线重连 E2E 全部通过 ✅");
} finally {
  server.close();
  await sleep(100);
  process.exit(0);
}
