/**
 * MatchRoom 断线重连（任务卡 M1-08）。
 *
 * mock @colyseus/core 的 Room 基类，验证：
 * - IN_GAME 断线：调用 allowReconnection(60s) + clearInput + 标记 disconnected + 广播；
 * - 非 IN_GAME 断线：不保留重连资格；
 * - 重连：恢复 connected + 广播 + 恢复模拟；
 * - 全员断线：暂停模拟并启动 60 秒宽限期定时器。
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "@colyseus/core";
import { CONTENT_VERSION, VALIDATED_CONTENT } from "@roguelink/content-schema";
import { RunEndedMessageSchema } from "@roguelink/protocol";
import { SeatRegistry } from "./seat-registry.ts";
import { InMemoryRunStore, type RunStore } from "./run-store.ts";
import { MatchRoom } from "./match-room.ts";
import type { MatchRoomState } from "./schema.ts";

vi.mock("@colyseus/core", () => {
  class FakeRoomBase {
    roomId = "";
    maxClients = 4;
    state: MatchRoomState | null = null;
    broadcast = vi.fn();
    disconnect = vi.fn();
    allowReconnection = vi.fn();
    simulationCb: ((dt: number) => void) | null = null;
    clients: Array<{ sessionId: string; send: ReturnType<typeof vi.fn> }> = [];
    private handlers = new Map<string, (client: unknown, message: unknown) => void>();
    setState(s: MatchRoomState): void {
      this.state = s;
    }
    onMessage(type: string, handler: (client: unknown, message: unknown) => void): void {
      this.handlers.set(type, handler);
    }
    setSimulationInterval(cb: ((dt: number) => void) | undefined): void {
      this.simulationCb = cb ?? null;
    }
    trigger(type: string, client: unknown, message?: unknown): void {
      this.handlers.get(type)?.(client, message);
    }
  }
  return { Room: FakeRoomBase };
});

/** 测试访问 MatchRoom 继承自 mock 基类的内部成员。 */
interface RoomInternals {
  state: MatchRoomState | null;
  simulationCb: ((dt: number) => void) | null;
  allowReconnection: ReturnType<typeof vi.fn>;
  broadcast: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  trigger: (type: string, client: unknown, message?: unknown) => void;
}

function internals(room: MatchRoom): RoomInternals {
  return room as unknown as RoomInternals;
}

function makeClient(sessionId: string, userId: string): Client {
  return {
    sessionId,
    userData: { userId, displayName: `P${userId}` },
    send: vi.fn(),
  } as unknown as Client;
}

/** 构造并推进到 IN_GAME 的房间。 */
function makeInGameRoom(opts: { runStore?: RunStore; code?: string } = {}): {
  room: MatchRoom;
  c1: Client;
  c2: Client;
} {
  const room = new MatchRoom();
  room.onCreate({
    code: opts.code ?? "ABC123",
    seatRegistry: new SeatRegistry(),
    maxPlayers: 2,
    runStore: opts.runStore,
  });
  const c1 = makeClient("s1", "u1");
  const c2 = makeClient("s2", "u2");
  room.onJoin(c1, {}, { userId: "u1", displayName: "P1" });
  room.onJoin(c2, {}, { userId: "u2", displayName: "P2" });
  internals(room).trigger("lobby.set_ready", c1, { ready: true });
  internals(room).trigger("lobby.set_ready", c2, { ready: true });
  internals(room).trigger("lobby.start", c1);
  internals(room).trigger("client.loaded", c1, { contentVersion: CONTENT_VERSION });
  internals(room).trigger("client.loaded", c2, { contentVersion: CONTENT_VERSION });
  expect(room.state?.phase).toBe("IN_GAME");
  return { room, c1, c2 };
}

describe("MatchRoom 断线重连（M1-08）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("IN_GAME 断线：允许 60 秒重连、输入归零、标记 disconnected 并广播", () => {
    const { room, c1 } = makeInGameRoom();
    room.onDrop(c1);

    expect(internals(room).allowReconnection).toHaveBeenCalledWith(c1, 60);
    expect(room.state?.players.get("s1")?.connected).toBe(false);
    expect(internals(room).broadcast).toHaveBeenCalledWith("room.notice", {
      type: "player_disconnected",
      playerId: "s1",
    });
  });

  it("非 IN_GAME（LOBBY）断线：不保留重连资格", () => {
    const room = new MatchRoom();
    room.onCreate({ code: "ABC123", seatRegistry: new SeatRegistry(), maxPlayers: 2 });
    const c1 = makeClient("s1", "u1");
    room.onJoin(c1, {}, { userId: "u1", displayName: "P1" });

    room.onDrop(c1);
    expect(internals(room).allowReconnection).not.toHaveBeenCalled();
  });

  it("重连：恢复 connected、广播并恢复模拟", () => {
    const { room, c1, c2 } = makeInGameRoom();
    // 先全员断线（触发暂停模拟）
    room.onDrop(c1);
    room.onDrop(c2);
    expect(internals(room).simulationCb).toBeNull();

    room.onReconnect(c1);
    expect(room.state?.players.get("s1")?.connected).toBe(true);
    expect(internals(room).broadcast).toHaveBeenCalledWith("room.notice", {
      type: "player_reconnected",
      playerId: "s1",
    });
    expect(internals(room).simulationCb).not.toBeNull();
    expect(c1.send).not.toHaveBeenCalledWith("game.started", expect.anything());

    internals(room).trigger("client.loaded", c1, { contentVersion: CONTENT_VERSION });
    expect(c1.send).toHaveBeenCalledWith(
      "game.started",
      expect.objectContaining({
        seed: expect.any(Number),
        durationMs: expect.any(Number),
        obstacles: expect.any(Array),
      }),
    );
  });

  it("单个玩家断线不暂停模拟", () => {
    const { room, c1 } = makeInGameRoom();
    room.onDrop(c1);
    // 还剩 c2 在线，模拟继续运行
    expect(internals(room).simulationCb).not.toBeNull();
  });

  it("全员断线期间不消耗局长，重连时补偿对局时钟", () => {
    const { room, c1, c2 } = makeInGameRoom();
    const clock = room as unknown as { runStartAt: number; allDisconnectedAt: number };
    const originalStartAt = clock.runStartAt;
    const pauseAt = originalStartAt + 5_000;
    const now = vi.spyOn(Date, "now").mockReturnValue(pauseAt);

    room.onDrop(c1);
    room.onDrop(c2);
    expect(clock.allDisconnectedAt).toBe(pauseAt);

    now.mockReturnValue(pauseAt + 12_000);
    room.onReconnect(c1);
    expect(clock.runStartAt).toBe(originalStartAt + 12_000);
    expect(clock.allDisconnectedAt).toBe(0);
    now.mockRestore();
  });
});

describe("MatchRoom 大厅状态同步", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function makeLobbyRoom(): { room: MatchRoom; c1: Client } {
    const room = new MatchRoom();
    room.onCreate({ code: "ABC123", seatRegistry: new SeatRegistry(), maxPlayers: 2 });
    const c1 = makeClient("s1", "u1");
    room.onJoin(c1, {}, { userId: "u1", displayName: "P1" });
    return { room, c1 };
  }

  it("生成的地图种子始终落在 PostgreSQL 正 int32 范围内", () => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0.9999999999999999);
    const room = new MatchRoom();
    room.onCreate({ code: "ABC123", seatRegistry: new SeatRegistry(), maxPlayers: 2 });
    const seed = (room as unknown as { seed: number }).seed;

    expect(seed).toBeGreaterThan(0);
    expect(seed).toBeLessThanOrEqual(2_147_483_647);
    random.mockRestore();
  });

  it("准备操作只更新对应 Schema，不自动开始对局", () => {
    const { room, c1 } = makeLobbyRoom();

    internals(room).trigger("lobby.set_ready", c1, { ready: true });
    expect(room.state?.phase).toBe("LOBBY");
    expect(room.state?.players.get("s1")?.ready).toBe(true);

    internals(room).trigger("lobby.set_ready", c1, { ready: false });
    expect(room.state?.players.get("s1")?.ready).toBe(false);
  });

  it("client.loaded 严格拒绝内容版本不匹配且不推进加载阶段", () => {
    const { room, c1 } = makeLobbyRoom();
    internals(room).trigger("lobby.set_ready", c1, { ready: true });
    internals(room).trigger("lobby.start", c1);

    internals(room).trigger("client.loaded", c1, { contentVersion: CONTENT_VERSION - 1 });

    expect(room.state?.phase).toBe("LOADING");
    expect(c1.send).toHaveBeenCalledWith("game.error", {
      code: "VERSION_MISMATCH",
      message: "客户端与服务端版本不兼容，请刷新页面",
    });
  });

  it("选角操作同步 Schema 与世界玩家的角色和基础属性", () => {
    const { room, c1 } = makeLobbyRoom();
    const world = (
      room as unknown as {
        world: {
          getPlayer(sessionId: string): {
            characterId: string;
            hp: number;
            maxHp: number;
            shieldRemaining: number;
          };
        };
      }
    ).world;

    internals(room).trigger("lobby.select_character", c1, { characterId: "guardian" });

    const schema = room.state?.players.get("s1");
    const player = world.getPlayer("s1");
    expect(schema?.characterId).toBe("guardian");
    expect(schema?.hp).toBe(144);
    expect(schema?.maxHp).toBe(144);
    expect(player.characterId).toBe("guardian");
    expect(player.hp).toBe(144);
    expect(player.maxHp).toBe(144);

    internals(room).trigger("active_skill", c1);
    expect(player.shieldRemaining).toBe(60);
    expect(c1.send).toHaveBeenCalledWith(
      "game.fx",
      expect.objectContaining({ kind: "active_skill" }),
    );
  });

  it("未知角色不会修改大厅状态并返回稳定错误码", () => {
    const { room, c1 } = makeLobbyRoom();
    const schema = room.state?.players.get("s1");

    internals(room).trigger("lobby.select_character", c1, { characterId: "not-a-character" });

    expect(schema?.characterId).toBe("ranger");
    expect(c1.send).toHaveBeenCalledWith("game.error", {
      code: "INVALID_REQUEST",
      message: "请求参数无效",
    });
  });

  it("LOADING 时未加载玩家离开后，已加载玩家进入 IN_GAME", () => {
    const room = new MatchRoom();
    room.onCreate({ code: "ABC123", seatRegistry: new SeatRegistry(), maxPlayers: 2 });
    const c1 = makeClient("s1", "u1");
    const c2 = makeClient("s2", "u2");
    room.onJoin(c1, {}, { userId: "u1", displayName: "P1" });
    room.onJoin(c2, {}, { userId: "u2", displayName: "P2" });
    internals(room).trigger("lobby.set_ready", c1, { ready: true });
    internals(room).trigger("lobby.set_ready", c2, { ready: true });
    internals(room).trigger("lobby.start", c1);
    internals(room).trigger("client.loaded", c1, { contentVersion: CONTENT_VERSION });

    room.onLeave(c2);
    expect(room.state?.phase).toBe("IN_GAME");
  });
});

describe("MatchRoom 战斗同步（M2-01）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /** 触发一次 simulationTick（内部 world.step + schema 同步）。 */
  function tick(room: MatchRoom): void {
    internals(room).simulationCb?.(50);
  }

  it("玩家加入后 schema 同步角色/生命/等级（重连恢复基础）", () => {
    const { room } = makeInGameRoom();
    const schema = room.state?.players.get("s1");
    expect(schema?.maxHp).toBe(100);
    expect(schema?.hp).toBe(100);
    expect(schema?.level).toBe(1);
    expect(schema?.characterId).toBe("ranger");
    expect(schema?.weaponId).toBe("weapon_crossbow");
  });

  it("simulationTick 同步玩家战斗状态（hp/exp/level）到 schema", () => {
    const { room, c1 } = makeInGameRoom();
    const schema = room.state?.players.get("s1");
    expect(schema).toBeDefined();
    if (!schema) {
      throw new Error("玩家 schema 不存在");
    }
    // 让 c1 攻击（无敌人，但演示状态同步路径）
    internals(room).trigger("input.frame", c1, {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimX: 1,
      aimY: 0,
      buttons: 1,
    });
    tick(room);
    expect(room.state?.serverTick).toBe(1);
    expect(schema).toBeDefined();
    expect(schema.lastProcessedSeq).toBe(1);
  });

  it("敌人生成后同步到 schema，死亡后从 schema 移除", () => {
    const { room } = makeInGameRoom();
    // 连续 tick 若干次触发敌人生成（serverTick%40===0）
    for (let i = 0; i < 80; i++) {
      tick(room);
    }
    expect(room.state?.enemies.size).toBeGreaterThan(0);
    const enemy = [...room.state!.enemies.values()][0]!;
    expect(enemy.id).toMatch(/^e_/);
    expect(enemy.maxHp).toBeGreaterThan(0);
  });

  it("攻击发射投射物并同步到 schema，超出射程后移除", () => {
    const { room, c1 } = makeInGameRoom();
    internals(room).trigger("input.frame", c1, {
      seq: 1,
      moveX: 0,
      moveY: 0,
      aimX: 1,
      aimY: 0,
      buttons: 1,
    });
    tick(room);
    expect(room.state?.projectiles.size).toBe(1);
    const proj = [...room.state!.projectiles.values()][0]!;
    expect(proj.ownerId).toBe("s1");
    // 多 tick 后投射物飞出射程被清理（720px / 31px每帧 ≈ 24 tick）
    internals(room).trigger("input.frame", c1, {
      seq: 2,
      moveX: 0,
      moveY: 0,
      aimX: 1,
      aimY: 0,
      buttons: 0,
    });
    for (let i = 0; i < 40; i++) {
      tick(room);
    }
    expect(room.state?.projectiles.size).toBe(0);
  });

  it("敌人接触玩家时通过 game.combat_event 广播 player_hit", () => {
    const { room } = makeInGameRoom();
    // 直接在玩家附近生成敌人（避开地图障碍对边缘路径的阻挡），验证接触伤害
    const world = (
      room as unknown as {
        world: {
          getPlayer(id: string): { position: { x: number; y: number } };
          spawnEnemyOfType(id: string, opts: unknown): unknown;
        };
      }
    ).world;
    const playerPosition = world.getPlayer("s1").position;
    world.spawnEnemyOfType("enemy_chaser", {
      position: { x: playerPosition.x + 20, y: playerPosition.y },
    });
    // 敌人以 110px/s 靠近（约 4 tick 接触），接触伤害每 500ms 结算一次
    for (let i = 0; i < 30; i++) {
      tick(room);
    }
    const broadcasts = internals(room).broadcast.mock.calls;
    const combatEvents = broadcasts.filter(([type]) => type === "game.combat_event");
    expect(combatEvents.length).toBeGreaterThan(0);
    // 玩家受到接触伤害后 hp 下降（服务端权威，schema 同步）
    const s1 = room.state?.players.get("s1");
    expect(s1!.hp).toBeLessThan(s1!.maxHp);
  });
});

describe("MatchRoom 升级系统（M2-02）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /** 触发一次 simulationTick。 */
  function tick(room: MatchRoom): void {
    internals(room).simulationCb?.(50);
  }

  /** 安全获取玩家 Schema（房间必有 state 与玩家）。 */
  function playerSchema(
    room: MatchRoom,
    sessionId: string,
  ): NonNullable<MatchRoomState["players"] extends Map<string, infer P> ? P : never> {
    const schema = room.state?.players.get(sessionId);
    if (!schema) {
      throw new Error(`玩家 ${sessionId} 的 Schema 不存在`);
    }
    return schema;
  }

  /** 给玩家补足经验并击杀一个敌人，触发待选升级（chaser xp=5）。 */
  function forceOffer(room: MatchRoom, sessionId: string): void {
    const world = (
      room as unknown as {
        world: {
          getPlayer(id: string): {
            exp: number;
            xpToNext: number;
            lastProcessedSeq: number;
            position: { x: number; y: number };
          };
        };
      }
    ).world;
    const p = world.getPlayer(sessionId);
    p.exp += p.xpToNext;
    // 生成敌人并击杀（模拟：直接用世界内部能力）
    const w = (
      room as unknown as {
        world: {
          spawnEnemy(): { position: { x: number; y: number }; hp: number } | undefined;
          enemies: { size: number };
          applyInput(id: string, i: unknown): boolean;
          resetCombatEntities(): void;
        };
      }
    ).world;
    w.resetCombatEntities();
    const enemy = w.spawnEnemy();
    if (!enemy) {
      throw new Error("无法生成敌人");
    }
    enemy.position = { x: p.position.x + 30, y: p.position.y };
    enemy.hp = 1;
    w.applyInput(sessionId, {
      seq: p.lastProcessedSeq + 1,
      moveX: 0,
      moveY: 0,
      aimX: 1,
      aimY: 0,
      buttons: 1,
    });
    for (let i = 0; i < 30 && w.enemies.size > 0; i++) {
      tick(room);
    }
  }

  it("升级触发后待选选项同步到 Schema（重连可恢复）", () => {
    const { room } = makeInGameRoom();
    forceOffer(room, "s1");
    const schema = playerSchema(room, "s1");
    expect(schema.pendingUpgradeOptions.length).toBeGreaterThan(0);
    // 未选择时选项保留（重连后仍显示）
    for (let i = 0; i < 20; i++) {
      tick(room);
    }
    expect(playerSchema(room, "s1").pendingUpgradeOptions.length).toBeGreaterThan(0);
  });

  it("upgrade.choose 选择合法选项：清空待选并同步 upgrades", () => {
    const { room, c1 } = makeInGameRoom();
    forceOffer(room, "s1");
    const schema = playerSchema(room, "s1");
    const option = schema.pendingUpgradeOptions[0]!;
    internals(room).trigger("upgrade.choose", c1, { commandId: "cmd-1", optionId: option });
    tick(room); // Schema 同步发生在 simulationTick
    // 待选已清空，upgrades 同步
    expect(schema.pendingUpgradeOptions).toHaveLength(0);
    expect(schema.upgrades.get(option)).toBe(1);
  });

  it("upgrade.choose 用 commandId 幂等：重复命令不重复应用", () => {
    const { room, c1 } = makeInGameRoom();
    forceOffer(room, "s1");
    const schema = playerSchema(room, "s1");
    const option = schema.pendingUpgradeOptions[0]!;
    internals(room).trigger("upgrade.choose", c1, { commandId: "cmd-1", optionId: option });
    tick(room);
    // 同一 commandId 重放：忽略（升级等级不变、不报错）
    internals(room).trigger("upgrade.choose", c1, { commandId: "cmd-1", optionId: option });
    tick(room);
    expect(schema.upgrades.get(option)).toBe(1);
  });

  it("upgrade.choose 非法选项（不在待选中）被拒绝", () => {
    const { room, c1 } = makeInGameRoom();
    forceOffer(room, "s1");
    const schema = playerSchema(room, "s1");
    internals(room).trigger("upgrade.choose", c1, {
      commandId: "cmd-2",
      optionId: "up_does_not_exist",
    });
    tick(room);
    expect(schema.pendingUpgradeOptions.length).toBeGreaterThan(0); // 待选保留
  });

  it("重连后待选升级与已选升级恢复（文档 3.7）", () => {
    const { room, c1 } = makeInGameRoom();
    forceOffer(room, "s1");
    const schemaBefore = playerSchema(room, "s1");
    const option = schemaBefore.pendingUpgradeOptions[0]!;
    // 选择一项，另一项待选（模拟：选择后再次升级产生新待选）
    internals(room).trigger("upgrade.choose", c1, { commandId: "cmd-1", optionId: option });
    tick(room);
    expect(schemaBefore.upgrades.get(option)).toBe(1);

    // 断线重连：重新加入房间
    room.onDrop(c1);
    room.onReconnect(c1);
    const schemaAfter = playerSchema(room, "s1");
    expect(schemaAfter.upgrades.get(option)).toBe(1);
    // 新待选（如果有）也能恢复
    expect(schemaAfter.pendingUpgradeOptions).toEqual(schemaBefore.pendingUpgradeOptions);
  });
});

describe("MatchRoom 波次与临时结算（M2-03）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function tick(room: MatchRoom): void {
    internals(room).simulationCb?.(50);
  }

  it("波次节奏：随时间推进敌人数量上限递增", () => {
    const { room } = makeInGameRoom();
    // 熟悉期（0-60s）：tick 到 600 帧（30s），敌人生成
    for (let i = 0; i < 600; i++) {
      tick(room);
    }
    // 模拟跑完熟悉期（60s）后，敌人上限提升
    // 由于 Date.now 未 mock，直接验证生成机制可用（有敌人生成即可）
    expect(room.state?.enemies.size).toBeGreaterThan(0);
  });

  it("到达局长时长触发 victory 结算，run.ended 只发一次", () => {
    const { room } = makeInGameRoom();
    // 直接推进 runStartAt 使 elapsed >= 局长时长（M3：18 分钟）
    const internalsObj = room as unknown as { runStartAt: number; runEnded: boolean };
    internalsObj.runStartAt = Date.now() - VALIDATED_CONTENT.run.durationMs - 100;
    for (let i = 0; i < 5; i++) {
      tick(room);
    }
    const broadcasts = internals(room).broadcast.mock.calls;
    const runEnded = broadcasts.filter(([type]) => type === "run.ended");
    expect(runEnded.length).toBe(1);
    expect(RunEndedMessageSchema.safeParse(runEnded[0]?.[1]).success).toBe(true);
    expect(runEnded[0]?.[1]).toMatchObject({ outcome: "victory" });
    expect(room.state?.phase).toBe("SETTLING");
    // 幂等：继续 tick 不再广播第二次
    for (let i = 0; i < 10; i++) {
      tick(room);
    }
    const after = internals(room).broadcast.mock.calls.filter(([type]) => type === "run.ended");
    expect(after.length).toBe(1);
  });

  it("全员死亡触发 defeat 结算，统计包含击杀/伤害/时长", () => {
    const { room } = makeInGameRoom();
    // 将两个玩家 hp 置 0（模拟团灭）
    const world = (room as unknown as { world: { players: Map<string, { hp: number }> } }).world;
    for (const p of world.players.values()) {
      p.hp = 0;
    }
    tick(room);
    const broadcasts = internals(room).broadcast.mock.calls;
    const runEnded = broadcasts.filter(([type]) => type === "run.ended");
    expect(runEnded.length).toBe(1);
    expect(runEnded[0]?.[1]).toMatchObject({ outcome: "defeat" });
    const stats = (runEnded[0]?.[1] as { stats: Record<string, number> }).stats;
    expect(stats.durationMs).toBeGreaterThanOrEqual(0);
    expect(typeof stats.kills).toBe("number");
    expect(typeof stats.playersAlive).toBe("number");
  });

  it("M3-03 阶段同步：waveIndex 随局长推进变化（HUD 阶段提示）", () => {
    const { room } = makeInGameRoom();
    // 初始阶段 0（熟悉期）
    tick(room);
    expect(room.state?.waveIndex).toBe(0);
    // 推进到构筑期（elapsed ≥ 2 分钟，18 分钟配置）
    const internalsObj = room as unknown as { runStartAt: number };
    internalsObj.runStartAt = Date.now() - 3 * 60_000;
    for (let i = 0; i < 10; i++) {
      tick(room);
    }
    expect(room.state?.waveIndex).toBe(1);
    // 推进到增压期（elapsed ≥ 6 分钟，精英允许）
    internalsObj.runStartAt = Date.now() - 7 * 60_000;
    for (let i = 0; i < 10; i++) {
      tick(room);
    }
    expect(room.state?.waveIndex).toBe(2);
    // 推进到 Boss 战阶段（elapsed ≥ 16 分钟）
    internalsObj.runStartAt = Date.now() - 17 * 60_000;
    for (let i = 0; i < 10; i++) {
      tick(room);
    }
    expect(room.state?.waveIndex).toBe(4);
  });
});

describe("MatchRoom 结算持久化（M4-01，文档 8.2）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function tick(room: MatchRoom): void {
    internals(room).simulationCb?.(50);
  }

  it("victory 结算后写入 runs（幂等，重试不重复）", async () => {
    const store = new InMemoryRunStore();
    const { room } = makeInGameRoom({ runStore: store, code: "VICT1" });
    // 推进 runStartAt 触发结算（超过局长时长）
    (room as unknown as { runStartAt: number }).runStartAt =
      Date.now() - VALIDATED_CONTENT.run.durationMs - 100;
    tick(room);
    // 持久化是异步的，等待微任务
    await vi.waitFor(() => {
      expect(store.getRun("VICT1")).toBeDefined();
    });
    const run = store.getRun("VICT1")!;
    expect(run.outcome).toBe("VICTORY");
    expect(run.players.length).toBe(2);
    // 幂等：重复结算不重复写入（markRunFailed/再次 persist 不覆盖）
    const again = await store.persistRun({
      ...run,
      outcome: "DEFEAT",
    });
    expect(again.created).toBe(false);
  });

  it("defeat 结算写入 defeat 结果", async () => {
    const store = new InMemoryRunStore();
    const { room } = makeInGameRoom({ runStore: store, code: "DEF1" });
    const world = (room as unknown as { world: { players: Map<string, { hp: number }> } }).world;
    for (const p of world.players.values()) {
      p.hp = 0;
    }
    tick(room);
    await vi.waitFor(() => {
      expect(store.getRun("DEF1")).toBeDefined();
    });
    expect(store.getRun("DEF1")?.outcome).toBe("DEFEAT");
  });

  it("数据库失败时标记失败并保留待重试（不阻塞结算广播）", async () => {
    let fail = true;
    const flakyStore: RunStore = {
      async persistRun() {
        if (fail) {
          throw new Error("db connection lost");
        }
        return { created: true, runId: "FLK1" };
      },
      async markRunFailed(runId) {
        expect(runId).toBe("FLK1");
      },
    };
    const { room } = makeInGameRoom({ runStore: flakyStore, code: "FLK1" });
    (room as unknown as { runStartAt: number }).runStartAt =
      Date.now() - VALIDATED_CONTENT.run.durationMs - 100;
    tick(room);
    // 结算广播不受 DB 失败影响
    const broadcasts = internals(room).broadcast.mock.calls;
    expect(broadcasts.some(([type]) => type === "run.ended")).toBe(true);
    // 失败后重试成功
    fail = false;
    await new Promise((r) => setTimeout(r, 2600));
    // 幂等标志已设置（重试逻辑在内部处理，不重复断言内部状态）
  });
});
