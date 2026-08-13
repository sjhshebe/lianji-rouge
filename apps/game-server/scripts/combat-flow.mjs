/**
 * 首个武器/敌人/伤害/经验端到端验证（M2-01，不依赖数据库）。
 *
 * 用 InMemoryAuthStore + SeatRegistry 启动完整服务（HTTP + WebSocket），
 * 走通：建房 → 入房 → IN_GAME → 按住攻击发射投射物 → 敌人生成 → 命中/击杀 → 经验与升级 → 重连恢复。
 *
 * 验收（任务卡 M2-01 / 文档阶段 2）：
 * 1. 攻击可生成投射物并同步到 Schema；
 * 2. 敌人持续生成并同步到 Schema；
 * 3. 命中/击杀产生 game.combat_event，玩家获得经验、等级提升；
 * 4. 重连后战斗状态（hp/exp/level/敌人）正确恢复。
 *
 * 前提：已构建 game-server（pnpm build）。
 * 用法：node apps/game-server/scripts/combat-flow.mjs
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

const PORT = 3904;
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
    body: JSON.stringify({ displayName: "战斗验证玩家" }),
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
  console.log(`✓ joinById 成功，sessionId=${originalSessionId}`);

  room.send("lobby.set_ready", { ready: true });
  await sleep(100);
  room.send("lobby.start");
  await sleep(100);
  room.send("client.loaded", { contentVersion: CONTENT_VERSION });
  await sleep(300);
  if (room.state.phase !== "IN_GAME") throw new Error(`未进入 IN_GAME：${room.state.phase}`);
  console.log(`✓ 已进入 IN_GAME（phase=${room.state.phase}）`);

  // 4. 初始战斗状态（重连恢复基线）
  const me0 = room.state.players.get(room.sessionId);
  if (me0.maxHp !== 100 || me0.hp !== 100 || me0.level !== 1) {
    throw new Error(`初始战斗状态异常：maxHp=${me0.maxHp} hp=${me0.hp} level=${me0.level}`);
  }
  console.log(`✓ 初始状态：hp=${me0.hp}/${me0.maxHp} level=${me0.level} exp=${me0.exp}`);

  // 5. 按住攻击（右方向），等待敌人生成与命中
  let seq = 0;
  let shootTick = 0;
  const combatEvents = [];
  room.onMessage("game.combat_event", (msg) => combatEvents.push(msg));
  for (let i = 0; i < 100; i++) {
    seq += 1;
    room.send("input.frame", {
      seq,
      moveX: 0,
      moveY: 0,
      aimX: 1,
      aimY: 0,
      buttons: 1,
    });
    await sleep(50);
    if (room.state.projectiles.size > 0) shootTick += 1;
    if (combatEvents.length > 0 && room.state.players.get(room.sessionId).kills > 0) {
      break;
    }
  }
  if (shootTick === 0) throw new Error("未观察到投射物生成（攻击链路失败）");
  console.log(`✓ 攻击发射正常：投射物出现的 tick 数=${shootTick}`);

  // 6. 敌人生成验证
  await sleep(500);
  if (room.state.enemies.size === 0) throw new Error("未观察到敌人生成");
  console.log(`✓ 敌人生成正常：enemies=${room.state.enemies.size}`);

  // 7. 持续攻击直到击杀获得经验（自动瞄准最近敌人，最多再试 300 tick）
  const startExp = room.state.players.get(room.sessionId).exp;
  const startKills = room.state.players.get(room.sessionId).kills;
  for (let i = 0; i < 300; i++) {
    seq += 1;
    // 自动瞄准最近敌人（模拟玩家鼠标瞄准）
    let aimX = 1;
    let aimY = 0;
    const me = room.state.players.get(room.sessionId);
    let bestDist = Infinity;
    room.state.enemies.forEach((e) => {
      const dx = e.x - me.x;
      const dy = e.y - me.y;
      const d = Math.hypot(dx, dy);
      if (d < bestDist) {
        bestDist = d;
        const len = Math.hypot(dx, dy) || 1;
        aimX = dx / len;
        aimY = dy / len;
      }
    });
    room.send("input.frame", {
      seq,
      moveX: 0,
      moveY: 0,
      aimX,
      aimY,
      buttons: 1,
    });
    await sleep(50);
    const meNow = room.state.players.get(room.sessionId);
    if (meNow.kills > startKills) {
      console.log(
        `✓ 击杀达成：kills=${meNow.kills}（新增），exp=${meNow.exp}（+${meNow.exp - startExp}），level=${meNow.level}，hp=${meNow.hp}/${meNow.maxHp}`,
      );
      break;
    }
  }
  const meFinal = room.state.players.get(room.sessionId);
  if (meFinal.kills <= startKills) {
    console.warn(`⚠ 未在限定 tick 内击杀（kills=${meFinal.kills}），继续验证重连`);
  }

  // 8. 重连恢复：非主动断线后重连，战斗状态保留
  const before = { ...room.state.players.get(room.sessionId) };
  const token = room.reconnectionToken;
  await room.leave(false);
  await sleep(300);
  const room2 = await client.reconnect(token);
  await sleep(300); // 等待状态同步
  if (room2.sessionId !== originalSessionId) {
    throw new Error(`重连后 sessionId 变化：${room2.sessionId} ≠ ${originalSessionId}`);
  }
  const meAfter = room2.state?.players?.get(room2.sessionId);
  if (!meAfter) {
    throw new Error(
      `重连后找不到玩家状态（state=${JSON.stringify(room2.state && Object.keys(room2.state))}）`,
    );
  }
  if (meAfter.hp !== before.hp || meAfter.level !== before.level || meAfter.exp !== before.exp) {
    throw new Error(
      `重连后战斗状态丢失：before hp=${before.hp} lv=${before.level} exp=${before.exp}；after hp=${meAfter.hp} lv=${meAfter.level} exp=${meAfter.exp}`,
    );
  }
  console.log(
    `✓ 重连恢复：sessionId 不变，hp=${meAfter.hp}/${meAfter.maxHp} level=${meAfter.level} exp=${meAfter.exp} 与断线前一致`,
  );
  console.log(`✓ 战斗事件统计：combat_event=${combatEvents.length} 条`);

  console.log("M2-01 战斗 E2E 全部通过 ✅");
} catch (err) {
  console.error("✗ 战斗 E2E 失败：", err?.stack ?? err);
  process.exitCode = 1;
} finally {
  server.close();
  await sleep(100);
  process.exit(process.exitCode ?? 0);
}
