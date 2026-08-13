/**
 * M3-03 完整局可玩性验收（双人自动 bot，不依赖数据库）。
 *
 * 目的：跑通 18 分钟局长全流程（用 GAME_RUN_DURATION_MS 按比例缩放的短时验收局）：
 * - 双人建房 → 准备 → 开始 → 自动攻击击杀敌人 → 升级三选一；
 * - 经历全部 5 阶段（熟悉→构筑→精英×2→成型→Boss 战，阶段时间线按比例缩放）；
 * - 观察精英（词缀 ≥1）与 Boss（behaviorType=boss）出现；
 * - 等待 run.ended（胜利或团灭均为完整局结束），记录可玩性基线指标（文档 13.6）。
 *
 * 前提：已构建 game-server（pnpm build）。
 * 用法：GAME_RUN_DURATION_MS=60000 node apps/game-server/scripts/run-acceptance.mjs
 *   （GAME_RUN_DURATION_MS 缺省用内容配置 18 分钟——会跑很久，验收请显式缩短）
 */
// 注意：必须在 import dist 之前设置 env（MatchRoom 静态字段在类加载时求值）
process.env.GAME_RUN_DURATION_MS = process.env.GAME_RUN_DURATION_MS || "60000";

import { createServer } from "node:http";
import { createRequire } from "node:module";
import { CONTENT_VERSION } from "@roguelink/content-schema/version";
import { createApp } from "../dist/app.js";
import { createGameServer } from "../dist/game-server.js";
import { SeatRegistry } from "../dist/rooms/seat-registry.js";
import { InMemoryAuthStore } from "../dist/auth/in-memory-store.js";

const require = createRequire(import.meta.url);
const { Client } = require("../../web/node_modules/colyseus.js/build/cjs/index.js");

const PORT = 3907;
const BASE = `http://127.0.0.1:${PORT}`;
const RUN_MS = Number(process.env.GAME_RUN_DURATION_MS);
// 等待时间 = 局长时长 + 15s 缓冲（结算广播与脚本收尾）
const WAIT_MS = RUN_MS + 15_000;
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

async function reserveSeat(code, cookie, displayName) {
  const seat = await postJson(`/api/v1/rooms/${code}/reservations`, {}, cookie);
  if (seat.status !== 201) throw new Error(`订座失败: ${JSON.stringify(seat.body)}`);
  return seat.body.reservationToken;
}

async function joinRoom(code, seatToken) {
  const client = new Client(BASE);
  const room = await client.joinById(code, { seatToken });
  return { client, room };
}

/**
 * 可玩性指标采集器：挂到 room.state 变化与消息上，记录完整局过程中的关键数据。
 */
function createTracker(room, label) {
  const t = {
    label,
    kills: 0,
    level: 1,
    downed: false,
    downEvents: 0,
    revivesGiven: 0,
    eliteSeen: false,
    bossSeen: false,
    bossMaxHp: 0,
    bossHpSamples: [],
    upgradeChoices: 0,
    end: null,
  };
  room.onStateChange(() => {
    const me = room.state.players.get(room.sessionId);
    if (me) {
      t.kills = me.kills ?? 0;
      t.level = me.level ?? 1;
      t.downed = me.downed ?? false;
      t.revivesGiven = me.revivesGiven ?? 0;
    }
    room.state.enemies?.forEach((e) => {
      if ((e.affixIds?.length ?? 0) > 0) {
        t.eliteSeen = true;
      }
      if (e.behaviorType === "boss") {
        t.bossSeen = true;
        t.bossMaxHp = Math.max(t.bossMaxHp, e.maxHp ?? 0);
        t.bossHpSamples.push(e.hp ?? 0);
      }
    });
  });
  room.onMessage("game.combat_event", (msg) => {
    if (msg?.type === "down") {
      t.downEvents += 1;
    }
  });
  room.onMessage("run.ended", (msg) => {
    t.end = { outcome: msg.outcome, durationMs: msg.durationMs, stats: msg.stats ?? {} };
  });
  return t;
}

/** 自动战斗循环（参照 combat-flow 已验证的攻击模式）：每 50ms 发送攻击帧（aim 朝最近敌人）。 */
function startAutoAttack(room, label) {
  let seq = 0;
  const state = { sent: 0 };
  const timer = setInterval(() => {
    if (room.state.phase !== "IN_GAME") {
      return;
    }
    seq += 1;
    let aimX = 1;
    let aimY = 0;
    const me = room.state.players.get(room.sessionId);
    if (me) {
      let best = Infinity;
      room.state.enemies?.forEach((e) => {
        const dx = e.x - me.x;
        const dy = e.y - me.y;
        const d = Math.hypot(dx, dy);
        if (d < best) {
          best = d;
          const len = d || 1;
          aimX = dx / len;
          aimY = dy / len;
        }
      });
    }
    room.send("input.frame", {
      seq,
      moveX: 0,
      moveY: 0,
      aimX,
      aimY,
      buttons: BUTTON_PRIMARY_ATTACK,
    });
    state.sent += 1;
  }, 50);
  return { timer, state };
}

/** 升级自动选择：收到 offer 后从快照读取待选选项，选第一个。 */
function startAutoUpgrade(room, tracker) {
  let seq = 0;
  const onOffer = () => {
    setTimeout(() => {
      const me = room.state.players.get(room.sessionId);
      const options = me?.pendingUpgradeOptions ?? [];
      if (options.length > 0) {
        seq += 1;
        room.send("upgrade.choose", {
          commandId: `accept_${tracker.label}_${Date.now()}_${seq}`,
          optionId: options[0],
        });
        tracker.upgradeChoices += 1;
      }
    }, 120);
  };
  room.onMessage("game.upgrade_offer", onOffer);
}

const seatRegistry = new SeatRegistry();
const store = new InMemoryAuthStore();
const gameHandle = createGameServer({ seatRegistry });
const app = createApp({
  corsOrigins: ["http://localhost:5173"],
  auth: {
    store,
    cookieName: "dev_session",
    sessionTtlDays: 1,
    secureCookie: false,
    allowedOrigins: ["http://localhost:5173"],
  },
  rooms: {
    seatRegistry,
    session: { store, cookieName: "dev_session" },
    createMatchRoomInstance: gameHandle.createMatchRoomInstance,
  },
});
const server = createServer(app);
await gameHandle.gameServer.attach({ transport: gameHandle.transport });
gameHandle.transport.attachToServer(server);
server.listen(PORT, "0.0.0.0", () => {
  console.log(
    `[run-acceptance] 验收服务器 http://127.0.0.1:${PORT}（局长 ${RUN_MS}ms，按比例缩放阶段时间线）`,
  );
});

async function main() {
  // 登录两个游客（直接 fetch 拿 set-cookie，参照 bot-flow）
  const loginGuest = async (displayName) => {
    const res = await fetch(`${BASE}/api/v1/sessions/guest`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:5173" },
      body: JSON.stringify({ displayName }),
    });
    const cookie = res.headers.get("set-cookie")?.split(";")[0];
    if (!cookie) {
      throw new Error(`游客会话未返回 Cookie（HTTP ${res.status}）`);
    }
    return cookie;
  };
  const cookieA = await loginGuest("验收甲");
  const cookieB = await loginGuest("验收乙");
  const roomRes = await postJson("/api/v1/rooms", { maxPlayers: 2 }, cookieA);
  if (roomRes.status !== 201) {
    throw new Error(`建房失败: ${JSON.stringify(roomRes.body)}`);
  }
  const code = roomRes.body.code;
  const tokenA = await reserveSeat(code, cookieA, "验收甲");
  const tokenB = await reserveSeat(code, cookieB, "验收乙");

  const { room: roomA } = await joinRoom(code, tokenA);
  const { room: roomB } = await joinRoom(code, tokenB);
  const trackerA = createTracker(roomA, "A");
  const trackerB = createTracker(roomB, "B");
  startAutoUpgrade(roomA, trackerA);
  startAutoUpgrade(roomB, trackerB);

  // 双人流程：ready → start → loaded
  roomA.send("lobby.set_ready", { ready: true });
  roomB.send("lobby.set_ready", { ready: true });
  await sleep(300);
  roomA.send("lobby.start");
  await sleep(300);
  roomA.send("client.loaded", { contentVersion: CONTENT_VERSION });
  roomB.send("client.loaded", { contentVersion: CONTENT_VERSION });
  await sleep(800);
  if (roomA.state.phase !== "IN_GAME") {
    throw new Error(`未进入 IN_GAME：${roomA.state.phase}`);
  }

  const attackA = startAutoAttack(roomA, "A");
  const attackB = startAutoAttack(roomB, "B");
  const timers = [attackA.timer, attackB.timer];

  // 等待完整局结束（run.ended）
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    if (trackerA.end || trackerB.end) {
      break;
    }
    await sleep(200);
  }
  for (const t of timers) {
    clearInterval(t);
  }

  const end = trackerA.end ?? trackerB.end;
  if (!end) {
    throw new Error(`超时未收到 run.ended（${Math.round(WAIT_MS / 1000)}s）`);
  }

  const stats = end.stats;
  const summary = {
    outcome: end.outcome,
    durationMs: end.durationMs,
    teamKills: stats.kills ?? 0,
    teamDamage: Math.round(stats.damageDealt ?? 0),
    teamDamageTaken: Math.round(stats.damageTaken ?? 0),
    teamRevives: stats.revives ?? 0,
    teamLevels: stats.levels ?? 0,
    playersAlive: stats.playersAlive ?? 0,
    // 阶段覆盖（完整局验收）
    eliteSeen: trackerA.eliteSeen || trackerB.eliteSeen,
    bossSeen: trackerA.bossSeen || trackerB.bossSeen,
    bossMaxHp: Math.max(trackerA.bossMaxHp, trackerB.bossMaxHp),
    bossHpAtEnd: Math.min(
      trackerA.bossHpSamples.length ? trackerA.bossHpSamples[trackerA.bossHpSamples.length - 1] : 0,
      trackerB.bossHpSamples.length ? trackerB.bossHpSamples[trackerB.bossHpSamples.length - 1] : 0,
    ),
    playerA: {
      kills: trackerA.kills,
      level: trackerA.level,
      downEvents: trackerA.downEvents,
      upgrades: trackerA.upgradeChoices,
      attackFramesSent: attackA.state.sent,
    },
    playerB: {
      kills: trackerB.kills,
      level: trackerB.level,
      downEvents: trackerB.downEvents,
      upgrades: trackerB.upgradeChoices,
      attackFramesSent: attackB.state.sent,
    },
  };

  console.log("\n=== 完整局可玩性验收结果 ===");
  console.log(JSON.stringify(summary, null, 2));

  // 验收断言：完整局跑完 + 精英与 Boss 均出现过（outcome 如实记录，作为平衡基线）
  const failures = [];
  if (!end) failures.push("未收到 run.ended");
  if (!summary.eliteSeen) failures.push("全程未出现精英敌人");
  if (!summary.bossSeen) failures.push("全程未出现 Boss");
  if (summary.teamKills <= 0) failures.push("团队击杀为 0（自动攻击未生效？）");
  if (summary.teamLevels <= 0) failures.push("团队升级为 0（自动升级未生效？）");

  if (failures.length > 0) {
    console.error(`✗ 验收失败：${failures.join("；")}`);
    process.exitCode = 1;
  } else {
    console.log(
      `✓ 完整局验收通过：outcome=${summary.outcome}（完整局 ${Math.round(summary.durationMs / 1000)}s，精英与 Boss 均出现，可作为平衡基线）`,
    );
  }

  server.close();
  process.exit();
}

main().catch((err) => {
  console.error("验收脚本异常：", err);
  server.close();
  process.exit(1);
});
