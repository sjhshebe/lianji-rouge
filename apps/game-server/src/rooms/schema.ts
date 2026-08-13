import { MapSchema, Schema, type } from "@colyseus/schema";

/** 房间阶段（开发文档 6.1 状态机）。 */
export const ROOM_PHASES = ["LOBBY", "LOADING", "IN_GAME", "SETTLING", "CLOSED"] as const;
export type RoomPhase = (typeof ROOM_PHASES)[number];

export class PlayerSchema extends Schema {
  @type("string") userId = "";
  @type("string") displayName = "";
  @type("boolean") ready = false;
  @type("boolean") connected = true;
  // M1-06 权威位置：服务端唯一事实，客户端坐标不作事实（文档 6.2）
  @type("number") x = 0;
  @type("number") y = 0;
  /** 服务端已处理的最新输入序号（客户端据此确认/丢弃旧输入，文档 7.3）。 */
  @type("number") lastProcessedSeq = 0;

  // M2-01 战斗状态（服务端权威）
  @type("string") characterId = "";
  @type("string") weaponId = "";
  @type("number") hp = 0;
  @type("number") maxHp = 0;
  @type("number") level = 1;
  @type("number") exp = 0;
  @type("number") xpToNext = 0;
  @type("number") kills = 0;
  // M2-02 升级：已拥有升级（MapSchema 自动同步增量）
  @type({ map: "number" }) upgrades = new MapSchema<number>();
  /** 待选升级选项（空数组表示无待选；重连后仍显示，文档 3.7）。 */
  @type(["string"]) pendingUpgradeOptions: string[] = [];

  // M3 角色技能/救援/倒地（服务端权威）
  @type("boolean") downed = false;
  @type("number") downCount = 0;
  @type("number") shieldRemaining = 0;
  @type("number") activeCooldownMs = 0;
  /** 主动技能总冷却（ms，M3-02：客户端据此绘制冷却进度条；0=无技能）。 */
  @type("number") activeCooldownMaxMs = 0;
  @type("number") revivesGiven = 0;
  @type("number") radius = 16;
}

/** 敌人状态（M2-01，服务端权威）。 */
export class EnemySchema extends Schema {
  @type("string") id = "";
  @type("string") typeId = "";
  @type("number") x = 0;
  @type("number") y = 0;
  @type("number") hp = 0;
  @type("number") maxHp = 0;
  @type("number") radius = 0;
  // M3：行为类型与精英词缀（客户端区分渲染）
  @type("string") behaviorType = "";
  @type(["string"]) affixIds: string[] = [];
  /** AI 状态（M3-02：windup/charging 等，客户端危险预警，文档 4.4 至少 500ms 可反应）。 */
  @type("string") aiState = "";
}

/** 投射物状态（M2-01，服务端权威轨迹）。 */
export class ProjectileSchema extends Schema {
  @type("string") id = "";
  @type("string") ownerId = "";
  @type("string") ownerType = "player";
  @type("string") weaponId = "";
  @type("number") x = 0;
  @type("number") y = 0;
  @type("number") radius = 0;
}

export class MatchRoomState extends Schema {
  @type("string") code = "";
  @type("string") phase: RoomPhase = "LOBBY";
  @type("string") hostId = "";
  /** 对局服务端 tick 计数（仅 IN_GAME 递增，文档 6.3）。 */
  @type("number") serverTick = 0;
  /** M3-03 当前波次阶段索引（0 起，HUD 阶段提示，服务端权威）。 */
  @type("number") waveIndex = 0;
  @type({ map: PlayerSchema }) players = new MapSchema<PlayerSchema>();
  // M2-01：敌人与投射物（服务端权威事实，客户端仅渲染）
  @type({ map: EnemySchema }) enemies = new MapSchema<EnemySchema>();
  @type({ map: ProjectileSchema }) projectiles = new MapSchema<ProjectileSchema>();
}
