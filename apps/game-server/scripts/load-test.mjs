/**
 * M4-02 100 CCU 机器人压测（开发文档 13.5 网络与负载 / 12.1 容量目标）。
 *
 * 目标：25 个满员房间 × 4 人 = 100 并发客户端（CCU），记录真实容量边界：
 * - Tick p95 / 事件循环延迟 / 内存 / 连接数（通过 /health/metrics 采样）；
 * - bot 端建房/加入/输入错误数；
 * - 默认 LOAD_DURATION_MS=60s 验证脚本可跑通；正式 30 分钟压测设 LOAD_DURATION_MS=1800000。
 *
 * 前提：已构建 game-server（pnpm --filter @roguelink/game-server build）。
 * 用法：LOAD_DURATION_MS=60000 node apps/game-server/scripts/load-test.mjs
 */
process.env.LOAD_DURATION_MS = process.env.LOAD_DURATION_MS || "60000";

import { createServer } from "node:http";
import { createRequire } from "node:module";
import { createApp } from "../dist/app.js";
import { createGameServer } from "../dist/game-server.js";
import { SeatRegistry } from "../dist/rooms/seat-registry.js";
import { InMemoryAuthStore } from "../dist/auth/in-memory-store.js";

const require = createRequire(import.meta.url);
const { Client } = require("../../web/node_modules/colyseus.js/build/cjs/index.js");

const PORT = 3908;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOM_COUNT = Number(process.env.ROOM_COUNT ?? 25);
const PLAYERS_PER_ROOM = 4;
const DURATION_MS = Number(process.env.LOAD_DURATION_MS);
const SAMPLE_INTERVAL_MS = 5000;
const BUTTON_PRIMARY_ATTACK = 1 << 0;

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

/** 登录游客并返回 Cookie（参照 run-acceptance：直接 fetch 取 set-cookie）。 */
async function loginGuest(name) {
  const res = await fetch(`${BASE}/api/v1/sessions/guest`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:5173" },
    body: JSON.stringify({ displayName: name }),
  });
  const cookie = res.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error(`登录失败 HTTP ${res.status}`);
  return cookie;
}

async function reserveSeat(code, cookie) {
  const seat = await postJson(`/api/v1/rooms/${code}/reservations`, {}, cookie);
  if (seat.status !== 201) throw new Error(`订座失败: ${JSON.stringify(seat.body)}`);
  return seat.body.reservationToken;
}

async function joinRoom(code, seatToken) {
  const client = new Client(BASE);
  const room = await client.joinById(code, { seatToken });
  return { client, room };
}

// 压测服务器：关闭限流（100 客户端建房/订座会超默认 REST 限流）
const seatRegistry = new SeatRegistry();
const store = new InMemoryAuthStore();
const gameHandle = createGameServer({ seatRegistry });
const app = createApp({
  corsOrigins: ["http://localhost:5173"],
  rateLimiter: null,
  metrics: gameHandle.metrics,
  auth: {
    store,
    cookieName: "load_session",
    sessionTtlDays: 1,
    secureCookie: false,
    allowedOrigins: ["http://localhost:5173"],
  },
  rooms: {
    seatRegistry,
    session: { store, cookieName: "load_session" },
    createMatchRoomInstance: gameHandle.createMatchRoomInstance,
  },
});
const server = createServer(app);
await gameHandle.gameServer.attach({ transport: gameHandle.transport });
gameHandle.transport.attachToServer(server);
server.listen(PORT, "0.0.0.0", () => {
  console.log(
    `[load-test] 压测服务器 :${PORT}（目标 ${ROOM_COUNT} 房间 × ${PLAYERS_PER_ROOM} = ${ROOM_COUNT * PLAYERS_PER_ROOM} CCU，时长 ${DURATION_MS / 1000}s）`,
  );
});

/** 单个 bot：加入房间 → ready/start/loaded → 持续发输入帧。 */
async function spawnBot(code, seatToken, name) {
  const { room } = await joinRoom(code, seatToken);
  const bot = {
    name,
    room,
    errors: 0,
    frames: 0,
    timer: null,
    ready: false,
  };
  room.onError(() => {
    bot.errors += 1;
  });
  let seq = 0;
  bot.timer = setInterval(() => {
    if (room.state.phase !== "IN_GAME") return;
    seq += 1;
    // 移动（随机方向）+ 攻击，模拟真实玩家输入
    const angle = Math.random() * Math.PI * 2;
    room.send("input.frame", {
      seq,
      moveX: Math.cos(angle),
      moveY: Math.sin(angle),
      aimX: Math.cos(angle + 0.5),
      aimY: Math.sin(angle + 0.5),
      buttons: BUTTON_PRIMARY_ATTACK,
    });
    bot.frames += 1;
  }, 100);
  return bot;
}

async function main() {
  const failures = [];
  const bots = [];

  // 创建 25 个满员房间
  for (let r = 0; r < ROOM_COUNT; r += 1) {
    try {
      const hostCookie = await loginGuest(`压测房主${r}`);
      const roomRes = await postJson("/api/v1/rooms", { maxPlayers: PLAYERS_PER_ROOM }, hostCookie);
      if (roomRes.status !== 201) {
        failures.push(`房间${r} 建房失败 ${JSON.stringify(roomRes.body)}`);
        continue;
      }
      const code = roomRes.body.code;
      // 4 名玩家：房主 + 3 名加入者
      const cookies = [hostCookie];
      for (let i = 1; i < PLAYERS_PER_ROOM; i += 1) {
        cookies.push(await loginGuest(`压测玩家${r}_${i}`));
      }
      const seats = [];
      for (let i = 0; i < PLAYERS_PER_ROOM; i += 1) {
        seats.push(await reserveSeat(code, cookies[i]));
      }
      const roomBots = [];
      for (let i = 0; i < PLAYERS_PER_ROOM; i += 1) {
        roomBots.push(await spawnBot(code, seats[i], `R${r}P${i}`));
      }
      // 双人流程：全部 ready → 房主 start → 全部 loaded
      for (const b of roomBots) {
        b.room.send("lobby.set_ready", { ready: true });
      }
      await sleep(100);
      roomBots[0].room.send("lobby.start");
      await sleep(100);
      for (const b of roomBots) {
        b.room.send("client.loaded", { contentVersion: 1 });
      }
      bots.push(...roomBots);
    } catch (err) {
      failures.push(`房间${r} 搭建失败: ${String(err)}`);
    }
    if ((r + 1) % 5 === 0) {
      console.log(`  已建 ${r + 1}/${ROOM_COUNT} 房间`);
    }
  }

  await sleep(800);
  const connected = bots.length;
  const inGame = bots.filter((b) => b.room.state.phase === "IN_GAME").length;
  console.log(`\n✓ 客户端连接 ${connected}/${ROOM_COUNT * PLAYERS_PER_ROOM}，进入对局 ${inGame}`);

  // 采样 /health/metrics
  const samples = [];
  const deadline = Date.now() + DURATION_MS;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/health/metrics`);
      if (res.ok) {
        samples.push(await res.json());
      }
    } catch {
      // 忽略单次采样失败
    }
    await sleep(SAMPLE_INTERVAL_MS);
  }

  // 清理
  for (const b of bots) {
    clearInterval(b.timer);
    b.room.leave().catch(() => undefined);
  }

  // 汇总
  const tickP95s = samples.map((s) => s.tick.p95Ms).filter((v) => v > 0);
  const tickMaxs = samples.map((s) => s.tick.maxMs).filter((v) => v > 0);
  const rss = samples.map((s) => s.memory.rssMb);
  const evMax = samples.map((s) => s.eventLoop.maxMs);
  const clients = samples.map((s) => s.clients);
  const inGameRooms = samples.map((s) => s.rooms.IN_GAME);
  const summary = {
    durationSec: Math.round(DURATION_MS / 1000),
    targetCcu: ROOM_COUNT * PLAYERS_PER_ROOM,
    connectedCcu: connected,
    inGamePlayers: inGame,
    roomFailures: failures.length,
    failures: failures.slice(0, 5),
    // 容量边界（文档 12.1：Tick p95 < 10ms）
    tickP95Ms: {
      min: Math.min(...tickP95s, 0),
      max: Math.max(...tickP95s, 0),
      samples: tickP95s.length,
    },
    tickMaxMs: { max: Math.max(...tickMaxs, 0) },
    eventLoopMaxMs: { max: Math.max(...evMax, 0) },
    memoryRssMb: { min: Math.min(...rss, 0), max: Math.max(...rss, 0) },
    clientsObserved: { min: Math.min(...clients, 0), max: Math.max(...clients, 0) },
    inGameRoomsObserved: { max: Math.max(...inGameRooms, 0) },
    botErrors: bots.reduce((s, b) => s + b.errors, 0),
    botFramesTotal: bots.reduce((s, b) => s + b.frames, 0),
  };

  console.log("\n=== 压测结果（容量边界） ===");
  console.log(JSON.stringify(summary, null, 2));

  // 断言：连接数达标 + 无建房失败 + 至少一次有效 tick 采样
  const issues = [];
  if (connected < ROOM_COUNT * PLAYERS_PER_ROOM) issues.push(`连接数不足 ${connected}`);
  if (failures.length > 0) issues.push(`建房失败 ${failures.length} 个`);
  if (tickP95s.length === 0) issues.push("无有效 tick 采样");

  if (issues.length > 0) {
    console.error(`✗ 压测未达标：${issues.join("；")}`);
    process.exitCode = 1;
  } else {
    console.log(
      `✓ 压测完成：${connected} CCU 连接，Tick p95 峰值 ${summary.tickP95Ms.max}ms（目标 <10ms），可作为容量边界记录`,
    );
  }

  server.close();
  process.exit();
}

main().catch((err) => {
  console.error("压测异常：", err);
  server.close();
  process.exit(1);
});
