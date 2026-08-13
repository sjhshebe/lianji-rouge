import { z } from "zod";
import { ERROR_CODES } from "../errors.js";
import { RoomPhaseSchema } from "./rest.js";
import {
  AxisValueSchema,
  CharacterIdSchema,
  CommandIdSchema,
  DisplayNameSchema,
  NonNegativeIntSchema,
  PlayerIdSchema,
} from "./common.js";

/**
 * Socket 消息 Schema（开发文档 7.2 与 6.2）。
 * 所有消息使用 .strict() 拒绝未知字段；数值拒绝 NaN/Infinity/越界。
 */

// ---------- 客户端 → 服务端 ----------

/** client.loaded：资源加载完成。 */
export const ClientLoadedMessageSchema = z
  .object({ contentVersion: NonNegativeIntSchema })
  .strict();

/** lobby.set_ready：设置准备状态。 */
export const LobbySetReadyMessageSchema = z.object({ ready: z.boolean() }).strict();

/** lobby.select_character：选择角色。 */
export const LobbySelectCharacterMessageSchema = z
  .object({ characterId: CharacterIdSchema })
  .strict();

/** lobby.start：房主请求开始。 */
export const LobbyStartMessageSchema = z.object({}).strict();

/** 按键位（buttons 位掩码）。 */
export const BUTTON_PRIMARY_ATTACK = 1 << 0;
export const BUTTON_ABILITY = 1 << 1;
export const BUTTON_INTERACT = 1 << 2;

/** 输入帧（文档 6.2）：客户端只上报操作意图，位置等由服务端权威判定。 */
export const InputFrameSchema = z
  .object({
    seq: NonNegativeIntSchema,
    moveX: AxisValueSchema,
    moveY: AxisValueSchema,
    aimX: AxisValueSchema,
    aimY: AxisValueSchema,
    buttons: NonNegativeIntSchema,
  })
  .strict();

/** upgrade.choose：选择升级选项（带 commandId 幂等）。 */
export const UpgradeChooseMessageSchema = z
  .object({
    commandId: CommandIdSchema,
    optionId: z.string().min(1).max(32),
  })
  .strict();

/** game.interact：救援或交互（带 commandId 幂等）。 */
export const GameInteractMessageSchema = z
  .object({
    commandId: CommandIdSchema,
    targetId: PlayerIdSchema,
  })
  .strict();

/** social.emote：非关键表情。 */
export const SocialEmoteMessageSchema = z.object({ emoteId: z.string().min(1).max(32) }).strict();

/** client.ping：客户端延迟探测（客户端时间戳，服务端回显计算 RTT）。 */
export const ClientPingMessageSchema = z.object({ ts: z.number().finite() }).strict();

/** server.pong：回显客户端时间戳供其计算往返延迟。 */
export const ServerPongMessageSchema = z
  .object({ ts: z.number().finite(), serverTs: z.number().finite().optional() })
  .strict();

// ---------- 服务端 → 客户端 ----------

/** room.notice：大厅成员、阶段及对局连接状态变化。 */
export const RoomNoticeMessageSchema = z
  .object({
    type: z.enum([
      "player_joined",
      "player_left",
      "host_changed",
      "player_ready",
      "phase_changed",
      "player_disconnected",
      "player_reconnected",
      "player_self_revived",
    ]),
    playerId: PlayerIdSchema.optional(),
    displayName: DisplayNameSchema.optional(),
    phase: RoomPhaseSchema.optional(),
  })
  .strict();

/** game.started：对局开始及初始参数。 */
export const GameStartedMessageSchema = z
  .object({
    seed: NonNegativeIntSchema,
    serverTickRate: z.number().int().positive(),
    /** Remaining run duration in milliseconds; optional for older servers. */
    durationMs: NonNegativeIntSchema.optional(),
    players: z
      .array(
        z
          .object({
            playerId: PlayerIdSchema,
            characterId: CharacterIdSchema,
            colorIndex: z.number().int().min(0),
          })
          .strict(),
      )
      .max(4),
    /** 权威世界边界；旧服务端消息可不提供。 */
    bounds: z
      .object({
        x: z.number().finite(),
        y: z.number().finite(),
        width: z.number().finite().positive(),
        height: z.number().finite().positive(),
      })
      .strict()
      .optional(),
    /** M3 半随机地图障碍（种子驱动，客户端渲染）。 */
    obstacles: z
      .array(
        z
          .object({
            id: z.string().min(1).max(32),
            x: z.number().finite(),
            y: z.number().finite(),
            width: z.number().finite(),
            height: z.number().finite(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

/** game.fx：粒子、音效、飘字等非关键表现（不承载权威事实）。 */
export const GameFxMessageSchema = z
  .object({
    fxId: z.string().min(1).max(32),
    kind: z.string().min(1).max(32),
    position: z.object({ x: z.number().finite(), y: z.number().finite() }).strict(),
    payload: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

/**
 * game.upgrade_offer：通知某玩家"现在需要三选一升级"。
 * 事件性通知，权威选项数据从 Schema（players[].pendingUpgradeOptions）读取，
 * 保证重连后可恢复显示（文档 3.7）。
 */
export const GameUpgradeOfferMessageSchema = z.object({}).strict();

/** game.combat_event：命中、死亡、救援等表现事件（权威结果在 Schema 状态中）。 */
export const GameCombatEventMessageSchema = z
  .object({
    eventId: z.string().min(1).max(64),
    type: z.enum(["hit", "kill", "down", "revive", "player_hit"]),
    actorId: PlayerIdSchema.optional(),
    targetId: PlayerIdSchema.optional(),
    position: z.object({ x: z.number().finite(), y: z.number().finite() }).strict().optional(),
    damage: z.number().finite().optional(),
  })
  .strict();

/** game.error：命令被拒绝及稳定错误码。 */
export const GameErrorMessageSchema = z
  .object({
    code: z.enum(ERROR_CODES),
    message: z.string().min(1),
    commandId: CommandIdSchema.optional(),
  })
  .strict();

/** run.ended：服务端已确定的结算结果。 */
const RunBuildEntrySchema = z
  .object({
    playerId: PlayerIdSchema,
    displayName: DisplayNameSchema,
    characterId: CharacterIdSchema,
    weaponId: z.string().min(1).max(32),
    upgrades: z.record(z.string().min(1).max(32), NonNegativeIntSchema),
  })
  .strict();

export const RunEndedMessageSchema = z
  .object({
    outcome: z.enum(["victory", "defeat", "abandoned"]),
    durationMs: NonNegativeIntSchema,
    stats: z.record(z.string(), z.number().finite()),
    build: z.array(RunBuildEntrySchema).max(4).optional(),
  })
  .strict();

/** session.replaced：新标签页替换旧连接。 */
export const SessionReplacedMessageSchema = z.object({}).strict();

/** server.notice：维护、版本升级或强制刷新。 */
export const ServerNoticeMessageSchema = z
  .object({
    type: z.enum(["maintenance", "version_bump"]),
    message: z.string().min(1),
  })
  .strict();

// ---------- 推断类型 ----------

export type ClientLoadedMessage = z.infer<typeof ClientLoadedMessageSchema>;
export type LobbySetReadyMessage = z.infer<typeof LobbySetReadyMessageSchema>;
export type LobbySelectCharacterMessage = z.infer<typeof LobbySelectCharacterMessageSchema>;
export type LobbyStartMessage = z.infer<typeof LobbyStartMessageSchema>;
export type InputFrame = z.infer<typeof InputFrameSchema>;
export type UpgradeChooseMessage = z.infer<typeof UpgradeChooseMessageSchema>;
export type GameInteractMessage = z.infer<typeof GameInteractMessageSchema>;
export type SocialEmoteMessage = z.infer<typeof SocialEmoteMessageSchema>;
export type ClientPingMessage = z.infer<typeof ClientPingMessageSchema>;
export type ServerPongMessage = z.infer<typeof ServerPongMessageSchema>;
export type RoomNoticeMessage = z.infer<typeof RoomNoticeMessageSchema>;
export type GameStartedMessage = z.infer<typeof GameStartedMessageSchema>;
export type GameFxMessage = z.infer<typeof GameFxMessageSchema>;
export type GameUpgradeOfferMessage = z.infer<typeof GameUpgradeOfferMessageSchema>;
export type GameCombatEventMessage = z.infer<typeof GameCombatEventMessageSchema>;
export type GameErrorMessage = z.infer<typeof GameErrorMessageSchema>;
export type RunEndedMessage = z.infer<typeof RunEndedMessageSchema>;
export type SessionReplacedMessage = z.infer<typeof SessionReplacedMessageSchema>;
export type ServerNoticeMessage = z.infer<typeof ServerNoticeMessageSchema>;
