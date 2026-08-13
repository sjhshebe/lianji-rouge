import { describe, expect, it } from "vitest";
import {
  BUTTON_ABILITY,
  BUTTON_PRIMARY_ATTACK,
  ClientLoadedMessageSchema,
  ClientPingMessageSchema,
  GameCombatEventMessageSchema,
  GameErrorMessageSchema,
  GameStartedMessageSchema,
  GameUpgradeOfferMessageSchema,
  InputFrameSchema,
  LobbySetReadyMessageSchema,
  LobbyStartMessageSchema,
  RoomNoticeMessageSchema,
  RunEndedMessageSchema,
  ServerNoticeMessageSchema,
  ServerPongMessageSchema,
  SessionReplacedMessageSchema,
  UpgradeChooseMessageSchema,
} from "../index.js";

const validFrame = {
  seq: 1,
  moveX: 0.5,
  moveY: -0.5,
  aimX: 1,
  aimY: 0,
  buttons: BUTTON_PRIMARY_ATTACK | BUTTON_ABILITY,
};

describe("InputFrameSchema（输入帧）", () => {
  it("接受合法输入帧", () => {
    expect(InputFrameSchema.safeParse(validFrame).success).toBe(true);
    expect(InputFrameSchema.safeParse({ ...validFrame, seq: 2_147_483_647 }).success).toBe(true);
  });

  it("非法：seq 非整数、负数、越界", () => {
    expect(InputFrameSchema.safeParse({ ...validFrame, seq: 1.5 }).success).toBe(false);
    expect(InputFrameSchema.safeParse({ ...validFrame, seq: -1 }).success).toBe(false);
    expect(InputFrameSchema.safeParse({ ...validFrame, seq: 2_147_483_648 }).success).toBe(false);
  });

  it("非法：轴向 NaN/Infinity/越界", () => {
    expect(InputFrameSchema.safeParse({ ...validFrame, moveX: Number.NaN }).success).toBe(false);
    expect(
      InputFrameSchema.safeParse({ ...validFrame, aimY: Number.POSITIVE_INFINITY }).success,
    ).toBe(false);
    expect(InputFrameSchema.safeParse({ ...validFrame, moveX: 2 }).success).toBe(false);
  });

  it("非法：buttons 负数、非整数、未知字段", () => {
    expect(InputFrameSchema.safeParse({ ...validFrame, buttons: -1 }).success).toBe(false);
    expect(InputFrameSchema.safeParse({ ...validFrame, buttons: 1.5 }).success).toBe(false);
    expect(InputFrameSchema.safeParse({ ...validFrame, hack: true }).success).toBe(false);
  });
});

describe("各消息 Schema", () => {
  it("client.loaded：合法与未知字段", () => {
    expect(ClientLoadedMessageSchema.safeParse({ contentVersion: 1 }).success).toBe(true);
    expect(ClientLoadedMessageSchema.safeParse({ contentVersion: 1, extra: 2 }).success).toBe(
      false,
    );
    expect(ClientLoadedMessageSchema.safeParse({}).success).toBe(false);
  });

  it("lobby.set_ready 与 lobby.start", () => {
    expect(LobbySetReadyMessageSchema.safeParse({ ready: true }).success).toBe(true);
    expect(LobbySetReadyMessageSchema.safeParse({ ready: "yes" }).success).toBe(false);
    expect(LobbyStartMessageSchema.safeParse({}).success).toBe(true);
    expect(LobbyStartMessageSchema.safeParse({ any: 1 }).success).toBe(false);
  });

  it("room.notice：覆盖大厅、阶段及断线/自救通知", () => {
    const notices = [
      { type: "player_joined", playerId: "p1", displayName: "守卫" },
      { type: "player_left", playerId: "p1" },
      { type: "host_changed", playerId: "p2" },
      { type: "player_ready", playerId: "p1" },
      { type: "phase_changed", phase: "IN_GAME" },
      { type: "player_disconnected", playerId: "p1" },
      { type: "player_reconnected", playerId: "p1" },
      { type: "player_self_revived", playerId: "p1" },
    ] as const;

    for (const notice of notices) {
      expect(RoomNoticeMessageSchema.safeParse(notice).success).toBe(true);
    }
    expect(
      RoomNoticeMessageSchema.safeParse({ type: "phase_changed", phase: "BROKEN" }).success,
    ).toBe(false);
    expect(RoomNoticeMessageSchema.safeParse({ type: "unknown" }).success).toBe(false);
    expect(
      RoomNoticeMessageSchema.safeParse({ type: "player_disconnected", extra: true }).success,
    ).toBe(false);
  });

  it("upgrade.choose：commandId 幂等 + 未知字段拒绝", () => {
    expect(
      UpgradeChooseMessageSchema.safeParse({ commandId: "cmd_1", optionId: "opt_2" }).success,
    ).toBe(true);
    expect(UpgradeChooseMessageSchema.safeParse({ optionId: "opt_2" }).success).toBe(false);
    expect(UpgradeChooseMessageSchema.safeParse({ commandId: "", optionId: "x" }).success).toBe(
      false,
    );
  });

  it("game.error：稳定错误码 + commandId 可选", () => {
    expect(
      GameErrorMessageSchema.safeParse({
        code: "RATE_LIMITED",
        message: "太频繁",
        commandId: "cmd_9",
      }).success,
    ).toBe(true);
    expect(GameErrorMessageSchema.safeParse({ code: "ROOM_FULL", message: "满" }).success).toBe(
      true,
    );
    expect(GameErrorMessageSchema.safeParse({ code: "HACK", message: "x" }).success).toBe(false);
  });

  it("game.started：玩家列表上限 4、种子校验", () => {
    const players = Array.from({ length: 4 }, (_, i) => ({
      playerId: `p${i}`,
      characterId: "guardian",
      colorIndex: i,
    }));
    expect(
      GameStartedMessageSchema.safeParse({
        seed: 42,
        serverTickRate: 20,
        durationMs: 1_080_000,
        bounds: { x: 0, y: 0, width: 3840, height: 2160 },
        players,
      }).success,
    ).toBe(true);
    expect(
      GameStartedMessageSchema.safeParse({
        seed: 42,
        serverTickRate: 20,
        bounds: { x: 0, y: 0, width: 0, height: 2160 },
        players,
      }).success,
    ).toBe(false);
    expect(
      GameStartedMessageSchema.safeParse({
        seed: 42,
        serverTickRate: 20,
        players: [...players, ...players],
      }).success,
    ).toBe(false);
    expect(
      GameStartedMessageSchema.safeParse({ seed: -1, serverTickRate: 20, players }).success,
    ).toBe(false);
  });

  it("game.combat_event：事件类型枚举", () => {
    expect(
      GameCombatEventMessageSchema.safeParse({
        eventId: "evt_1",
        type: "kill",
        actorId: "p1",
        targetId: "p2",
      }).success,
    ).toBe(true);
    expect(
      GameCombatEventMessageSchema.safeParse({ eventId: "evt_1", type: "teleport", actorId: "p1" })
        .success,
    ).toBe(false);
  });

  it("game.combat_event（M2-01）：player_hit 类型与 position/damage 可选字段", () => {
    expect(
      GameCombatEventMessageSchema.safeParse({
        eventId: "evt_2",
        type: "player_hit",
        targetId: "p1",
        position: { x: 10, y: 20 },
        damage: 8,
      }).success,
    ).toBe(true);
    // hit 允许省略 actorId/targetId/position/damage（可选）
    expect(GameCombatEventMessageSchema.safeParse({ eventId: "evt_3", type: "hit" }).success).toBe(
      true,
    );
    // position 拒绝非有限数
    expect(
      GameCombatEventMessageSchema.safeParse({
        eventId: "evt_4",
        type: "player_hit",
        position: { x: NaN, y: 0 },
      }).success,
    ).toBe(false);
  });

  it("run.ended：兼容旧消息并严格校验可选构筑", () => {
    const base = {
      outcome: "victory" as const,
      durationMs: 180_000,
      stats: { kills: 12, revives: 1 },
    };
    const entry = {
      playerId: "s1",
      displayName: "玩家一",
      characterId: "ranger",
      weaponId: "weapon_crossbow",
      upgrades: { up_damage: 2 },
    };

    expect(RunEndedMessageSchema.safeParse(base).success).toBe(true);
    expect(RunEndedMessageSchema.safeParse({ ...base, build: [entry] }).success).toBe(true);
    expect(
      RunEndedMessageSchema.safeParse({ ...base, build: [{ ...entry, extra: true }] }).success,
    ).toBe(false);
    expect(
      RunEndedMessageSchema.safeParse({
        ...base,
        build: [{ ...entry, upgrades: { up_damage: -1 } }],
      }).success,
    ).toBe(false);
    expect(RunEndedMessageSchema.safeParse({ ...base, build: Array(5).fill(entry) }).success).toBe(
      false,
    );
  });

  it("client.ping / server.pong（延迟探测）", () => {
    // 合法：有限时间戳
    expect(ClientPingMessageSchema.safeParse({ ts: 1723456789012 }).success).toBe(true);
    expect(
      ServerPongMessageSchema.safeParse({ ts: 1723456789012, serverTs: 1723456789100 }).success,
    ).toBe(true);
    // pong 可省略 serverTs
    expect(ServerPongMessageSchema.safeParse({ ts: 1723456789012 }).success).toBe(true);
    // 非法：NaN / Infinity / 未知字段
    expect(ClientPingMessageSchema.safeParse({ ts: NaN }).success).toBe(false);
    expect(ClientPingMessageSchema.safeParse({ ts: Infinity }).success).toBe(false);
    expect(ClientPingMessageSchema.safeParse({ ts: 1, hack: true }).success).toBe(false);
  });

  it("server.notice 与 session.replaced", () => {
    expect(
      ServerNoticeMessageSchema.safeParse({ type: "maintenance", message: "维护中" }).success,
    ).toBe(true);
    expect(SessionReplacedMessageSchema.safeParse({}).success).toBe(true);
  });

  it("game.upgrade_offer（M2-02）：空对象事件，拒绝未知字段", () => {
    expect(GameUpgradeOfferMessageSchema.safeParse({}).success).toBe(true);
    expect(GameUpgradeOfferMessageSchema.safeParse({ optionId: "x" }).success).toBe(false);
  });
});
