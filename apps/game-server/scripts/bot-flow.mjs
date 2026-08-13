/**
 * M2 垂直切片机器人集成测试（双人完整流程，不依赖数据库）。
 *
 * 覆盖（任务卡 M2-03 验收）：
 * - 建房 → 双人入房 → 准备 → 开始 → 进入 IN_GAME；
 * - 战斗击杀 → 触发升级三选一 → 选择选项 → 已选升级生效；
 * - 断线重连后敌人、经验、升级状态正确；
 * - 团灭触发 defeat 临时结算，run.ended 只收到一次；
 * - 结算后阶段进入 SETTLING。
 *
 * 前提：已构建 game-server（pnpm build）。
 * 用法：node apps/game-server/scripts/bot-flow.mjs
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

const PORT = 3906;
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

/** 用一个已登录 cookie 在指定房间订座。 */
async function reserveSeat(code, cookie, displayName) {
  const seat = await postJson(`/api/v1/rooms/${code}/reservations`, {}, cookie);
  if (seat.status !== 201) throw new Error(`订座失败: ${JSON.stringify(seat.body)}`);
  return seat.body.reservationToken;
}

/** 客户端加入房间（不自动 start，供双人流程控制）。 */
async function joinRoom(code, seatToken) {
  const client = new Client(BASE);
  const room = await client.joinById(code, { seatToken });
  return { client, room };
}

/** 双人流程：双方入房 → 全部 ready → 房主 start → 双方 loaded → IN_GAME。 */
async function startMatch(rooms, hostRoom) {
  for (const { room } of rooms) {
    room.send("lobby.set_ready", { ready: true });
  }
  await sleep(200);
  hostRoom.send("lobby.start");
  await sleep(200);
  for (const { room } of rooms) {
    room.send("client.loaded", { contentVersion: CONTENT_VERSION });
  }
  await sleep(500);
  for (const { room } of rooms) {
    if (room.state.phase !== "IN_GAME") {
      throw new Error(`未进入 IN_GAME：${room.state.phase}`);
    }
  }
}

const seatRegistry = new SeatRegistry();
const store = new InMemoryAuthStore();
const gameHandle = createGameServer({ seatRegistry });
const app = createApp({
  corsOrigins: ["http://localhost:5173"],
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

let room1;
let room2;

try {
  // 1. host 建房 + 双方订座（同一房间）+ 双人入房 + IN_GAME
  const hostLogin = await fetch(`${BASE}/api/v1/sessions/guest`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:5173" },
    body: JSON.stringify({ displayName: "机器人A" }),
  });
  const hostCookie = hostLogin.headers.get("set-cookie")?.split(";")[0];
  if (!hostCookie) throw new Error("host 登录失败");
  const guestLogin = await fetch(`${BASE}/api/v1/sessions/guest`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:5173" },
    body: JSON.stringify({ displayName: "机器人B" }),
  });
  const guestCookie = guestLogin.headers.get("set-cookie")?.split(";")[0];
  if (!guestCookie) throw new Error("guest 登录失败");

  const created = await postJson("/api/v1/rooms", {}, hostCookie);
  if (created.status !== 201) throw new Error(`建房失败: ${JSON.stringify(created.body)}`);
  const code = created.body.code;
  const seatTokenA = await reserveSeat(code, hostCookie, "机器人A");
  const seatTokenB = await reserveSeat(code, guestCookie, "机器人B");
  const connA = await joinRoom(code, seatTokenA);
  room1 = connA.room;
  const connB = await joinRoom(code, seatTokenB);
  room2 = connB.room;
  await startMatch([connA, connB], room1);
  console.log(`✓ 建房 ${code}，双人进入 IN_GAME`);

  const sid1 = room1.sessionId;
  const sid2 = room2.sessionId;

  // 2. 战斗击杀：机器人A持续攻击（自动瞄准最近敌人），直到击杀并触发升级
  let upgraded = false;
  let seq = 0;
  for (let i = 0; i < 400 && !upgraded; i++) {
    seq += 1;
    let aimX = 1;
    let aimY = 0;
    const me = room1.state.players.get(sid1);
    let best = Infinity;
    room1.state.enemies.forEach((e) => {
      const dx = e.x - me.x;
      const dy = e.y - me.y;
      const d = Math.hypot(dx, dy);
      if (d < best) {
        best = d;
        const len = Math.hypot(dx, dy) || 1;
        aimX = dx / len;
        aimY = dy / len;
      }
    });
    room1.send("input.frame", { seq, moveX: 0, moveY: 0, aimX, aimY, buttons: 1 });
    await sleep(50);
    if (me.pendingUpgradeOptions.length > 0) {
      upgraded = true;
      console.log(
        `✓ 击杀后触发升级三选一：options=${me.pendingUpgradeOptions.join(",")} level=${me.level}`,
      );
    }
  }
  if (!upgraded) {
    throw new Error("未在限定时间内触发升级（战斗链路失败）");
  }

  // 3. 选择第一个选项，验证已选升级生效
  const option = room1.state.players.get(sid1).pendingUpgradeOptions[0];
  room1.send("upgrade.choose", { commandId: "cmd-up-1", optionId: option });
  await sleep(200);
  const meAfterChoose = room1.state.players.get(sid1);
  if ((meAfterChoose.upgrades.get(option) ?? 0) !== 1) {
    throw new Error(`选择后升级未生效：${option}`);
  }
  console.log(`✓ 选择 ${option} 生效，upgrades.size=${meAfterChoose.upgrades.size}`);

  // 4. 断线重连：机器人A非主动断线重连，验证战斗状态一致
  const beforeReconnect = {
    hp: meAfterChoose.hp,
    level: meAfterChoose.level,
    exp: meAfterChoose.exp,
    upgrades: [...meAfterChoose.upgrades.entries()],
  };
  const token = room1.reconnectionToken;
  await room1.leave(false);
  await sleep(300);
  const room1b = await new Client(BASE).reconnect(token);
  await sleep(300);
  if (room1b.sessionId !== sid1) {
    throw new Error(`重连 sessionId 变化：${room1b.sessionId} ≠ ${sid1}`);
  }
  const meAfterReconnect = room1b.state.players.get(sid1);
  const sameHp = meAfterReconnect.hp === beforeReconnect.hp;
  const sameLevel = meAfterReconnect.level === beforeReconnect.level;
  const sameExp = meAfterReconnect.exp === beforeReconnect.exp;
  const sameUpgrades =
    beforeReconnect.upgrades.every(([id, lv]) => meAfterReconnect.upgrades.get(id) === lv) &&
    meAfterReconnect.upgrades.size === beforeReconnect.upgrades.length;
  if (!sameHp || !sameLevel || !sameExp || !sameUpgrades) {
    throw new Error(
      `重连后战斗状态丢失：hp ${beforeReconnect.hp}->${meAfterReconnect.hp}, ` +
        `level ${beforeReconnect.level}->${meAfterReconnect.level}, ` +
        `exp ${beforeReconnect.exp}->${meAfterReconnect.exp}, ` +
        `upgrades ${meAfterReconnect.upgrades.size}/${beforeReconnect.upgrades.length}`,
    );
  }
  console.log(`✓ 重连恢复：hp/level/exp/upgrades 与断线前一致（level=${meAfterReconnect.level}）`);

  // 5. 团灭结算：双人站定不攻击，等待敌人接触击杀 → defeat
  // 5. 团灭结算：双人站定不攻击，等待敌人接触击杀 → defeat
  //    幂等验证：服务端只广播一次 run.ended，但两个客户端各收到一次（各计一次）
  let runEndedClient1 = 0;
  let runEndedClient2 = 0;
  let outcome = null;
  room1b.onMessage("run.ended", (msg) => {
    runEndedClient1 += 1;
    outcome = msg.outcome;
  });
  room2.onMessage("run.ended", (msg) => {
    runEndedClient2 += 1;
    outcome = msg.outcome;
  });
  // 双人都不操作，敌人生成后接触击杀（接触伤害 8，100hp 需约 13 次接触）
  let seqIdle = 0;
  const startWait = Date.now();
  while (runEndedClient1 === 0 && runEndedClient2 === 0 && Date.now() - startWait < 120_000) {
    seqIdle += 1;
    // 无输入（站定），仅等待
    await sleep(500);
    const p1 = room1b.state.players.get(sid1);
    const p2 = room2.state.players.get(sid2);
    if (p1.hp === 0 && p2.hp === 0) {
      // 等待服务端结算广播
      await sleep(500);
    }
  }
  if (runEndedClient1 === 0 || runEndedClient2 === 0) {
    throw new Error(
      `未收到 run.ended：客户端1=${runEndedClient1} 次，客户端2=${runEndedClient2} 次`,
    );
  }
  if (runEndedClient1 !== 1 || runEndedClient2 !== 1) {
    throw new Error(
      `run.ended 幂等失败：客户端1=${runEndedClient1} 次，客户端2=${runEndedClient2} 次（各应只 1 次）`,
    );
  }
  if (outcome !== "defeat") {
    throw new Error(`结算结果应为 defeat，实际 ${outcome}`);
  }
  console.log(`✓ 团灭结算：两个客户端各收到 1 次 run.ended，outcome=${outcome}（幂等验证通过）`);

  // 6. 结算后阶段进入 SETTLING（轮询等待 Schema 同步）
  const phaseStart = Date.now();
  let phase = room1b.state.phase;
  let phaseProbe = 0;
  while (phase !== "SETTLING" && Date.now() - phaseStart < 5000) {
    await sleep(100);
    phase = room1b.state.phase;
    phaseProbe += 1;
    if (phaseProbe % 10 === 0) {
      console.log(`  [probe] phase=${phase} players=${room1b.state.players.size}`);
    }
  }
  if (phase !== "SETTLING") {
    console.error(`  客户端实际 phase=${phase}`);
    throw new Error(`结算后阶段应为 SETTLING，实际 ${phase}`);
  }
  console.log(`✓ 结算后阶段=${phase}`);

  console.log("M2 垂直切片机器人测试全部通过 ✅");
} catch (err) {
  console.error("✗ M2 机器人测试失败：", err?.stack ?? err);
  process.exitCode = 1;
} finally {
  try {
    room1?.leave();
  } catch {
    /* ignore */
  }
  try {
    room2?.leave();
  } catch {
    /* ignore */
  }
  server.close();
  await sleep(100);
  process.exit(process.exitCode ?? 0);
}
