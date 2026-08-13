/**
 * 权威世界模拟（文档 6.2/6.3/6.6 + M2 战斗/升级 + M3 多敌人 AI/技能/救援/Boss）。
 *
 * 服务端持有所有实体的唯一事实：
 * - 玩家：移动、攻击冷却、生命、等级、经验、主动技能、护盾、倒地救援；
 * - 敌人：行为 AI（追逐/冲锋/投射/坦克/辅助）、生命、接触伤害、精英词缀；
 * - Boss：三招式（近战横扫/弹幕环/召唤）+ 阶段转换；
 * - 投射物：直线/回旋刃飞行，命中与穿透（区分玩家/敌人来源）；
 * - 地图：半随机障碍块（文档 3.9）。
 * 客户端只上报操作意图（InputFrame），坐标、命中、伤害、经验由本模块判定。
 *
 * 约束：Tick 内不得访问数据库或发起远程请求（文档 12/16.5）。
 */

import {
  DEFAULT_PLAYER_SPEED,
  computeMoveDelta,
  moveAndClamp,
  normalizeMovement,
  type Vec2,
} from "@roguelink/movement";
import type {
  Affix,
  BossConfig,
  CharacterConfig,
  DifficultyScale,
  EnemyConfig,
  RescueConfig,
  UpgradeConfig,
  WeaponConfig,
} from "@roguelink/content-schema";
import { DEFAULT_MAP_BOUNDS, generateMap, circleOverlapsRect, type Obstacle } from "./map-gen.ts";

/** 世界边界（文档 3.9：固定尺寸开放地图）。 */
export interface WorldBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 玩家实体半径（M1-05 占位方块 32×32 的一半）。 */
export const PLAYER_RADIUS = 16;

/** 经验需求公式（文档 3.7）：next = round(10 + 5*level + 1.5*level²)。 */
export function xpForNextLevel(level: number): number {
  const safeLevel = Math.max(0, Math.floor(Number.isFinite(level) ? level : 0));
  return Math.round(10 + 5 * safeLevel + 1.5 * safeLevel * safeLevel);
}

/** 计算指定环刃在某一权威时刻的轨道位置。 */
export function orbitBladePosition(
  center: Vec2,
  bladeIndex: number,
  bladeCount: number,
  elapsedMs: number,
  radius: number,
  angularSpeed: number,
  phaseOffset = 0,
): Vec2 {
  const safeCount = Math.max(1, Math.floor(bladeCount));
  const index = Math.max(0, Math.floor(bladeIndex)) % safeCount;
  const angle = phaseOffset + (elapsedMs / 1000) * angularSpeed + (Math.PI * 2 * index) / safeCount;
  return {
    x: center.x + Math.cos(angle) * radius,
    y: center.y + Math.sin(angle) * radius,
  };
}

/** 升级选项等待超时（毫秒，文档 3.7：12 秒自动选择推荐项）。 */
export const UPGRADE_CHOICE_TIMEOUT_MS = 12_000;

/** 待选升级状态（存入房间状态，支持重连恢复显示）。 */
export interface PendingUpgrade {
  /** 合法选项（升级项 id 列表，1-3 个）。 */
  options: string[];
  /** 超时后自动选择的推荐项（权重最高的合法项）。 */
  recommend: string;
  /** 服务端 tick 计数：超过此值自动选择（tick=50ms）。 */
  deadlineTick: number;
}

/** 服务端权威玩家状态。 */
export interface WorldPlayer {
  readonly sessionId: string;
  position: Vec2;
  /** 已处理的最新输入帧序号（客户端据此确认）。 */
  lastProcessedSeq: number;
  /** 最新有效输入帧（保持按键：无新输入时沿用）。 */
  currentInput: Readonly<{
    moveX: number;
    moveY: number;
    aimX: number;
    aimY: number;
    buttons: number;
  }> | null;
  /** 当前角色配置 id。 */
  characterId: string;
  /** 当前武器配置 id。 */
  weaponId: string;
  /** 碰撞半径 px（来自角色配置）。 */
  radius: number;
  hp: number;
  maxHp: number;
  level: number;
  exp: number;
  /** 距下一级所需经验。 */
  xpToNext: number;
  /** 攻击剩余冷却（ms），<=0 可开火。 */
  attackCooldownMs: number;
  /** 累计击杀数（结算统计）。 */
  kills: number;
  /** 累计造成伤害（结算统计，M2-03）。 */
  damageDealt: number;
  /** 累计承受伤害（结算统计，M2-03）。 */
  damageTaken: number;
  /** 已拥有升级（upgradeId → 等级）。 */
  upgrades: ReadonlyMap<string, number>;
  /** 待选升级（非空表示该玩家等待三选一，不暂停移动/攻击）。 */
  pendingUpgrade: PendingUpgrade | null;
  /** 主动技能剩余冷却（ms，M3）。 */
  activeCooldownMs: number;
  /** 护盾剩余吸收量（M3，守卫主动技能；0=无护盾）。 */
  shieldRemaining: number;
  /** 护盾剩余时间（ms）。 */
  shieldRemainingMs: number;
  /** 冲刺剩余时间（ms，M3 游侠主动技能）。 */
  dashRemainingMs: number;
  /** 冲刺方向（归一化）。 */
  dashDir: Vec2;
  /** 倒地状态（M3：hp=0 后进入倒地，等待救援）。 */
  downed: boolean;
  /** 累计倒地次数（救援耗时递增，M3）。 */
  downCount: number;
  /** 救起后无敌剩余 ms（M3）。 */
  invincibleMs: number;
  /** 救援者 sessionId（M3：被救援中）。 */
  revivingBy: string | null;
  /** 被救援进度 ms（M3：累计 0→救援耗时）。 */
  reviveProgressMs: number;
  /** 救起累计次数（结算统计，M3）。 */
  revivesGiven: number;
  /** 单人自救是否已使用（文档 3.5：每局一次，单人模式）。 */
  selfReviveUsed: boolean;
}

/** 服务端权威敌人。 */
export interface WorldEnemy {
  readonly id: string;
  readonly typeId: string;
  position: Vec2;
  hp: number;
  maxHp: number;
  radius: number;
  moveSpeed: number;
  contactDamage: number;
  xpValue: number;
  /** 行为类型（M3：chaser/charger/shooter/tank/support）。 */
  readonly behaviorType: string;
  /** 精英词缀 id 列表（M3，空数组=普通敌人）。 */
  readonly affixIds: string[];
  // AI 状态（charger 冲锋、shooter 开火、support 治疗）
  aiState: string;
  aiTimerMs: number;
  /** 减速状态（命中减速升级，M3）：剩余毫秒与减速百分比。 */
  slowRemainingMs: number;
  slowPercent: number;
}

/** 服务端权威投射物。 */
export interface WorldProjectile {
  readonly id: string;
  readonly ownerId: string;
  readonly ownerType: "player" | "enemy";
  position: Vec2;
  /** 上一帧位置（扫掠碰撞检测用，M3：高速弹体不跳过目标）。 */
  prevPosition: Vec2;
  velocity: Vec2;
  damage: number;
  /** 剩余飞行距离（px），<=0 消失。 */
  rangeLeft: number;
  /** 剩余穿透次数（0=命中即消失）。 */
  pierceLeft: number;
  radius: number;
  readonly weaponId: string;
  /** 是否已进入返回阶段（回旋刃，M3）。 */
  returning: boolean;
  /** 环绕飞刃在所属玩家轨道上的稳定序号。 */
  orbitIndex?: number;
}

interface OrbitTrackState {
  phase: number;
  count: number;
  radius: number;
}

/** 客户端输入意图（协议已校验，这里用结构化字段）。 */
export interface WorldInput {
  seq: number;
  moveX: number;
  moveY: number;
  aimX: number;
  aimY: number;
  buttons: number;
}

/** 战斗事件（供 Schema 广播与客户端表现，文档 7.2 game.combat_event）。 */
export type CombatEvent =
  | { kind: "shot"; actorId: string; position: Vec2; aim: Vec2 }
  | { kind: "hit"; actorId: string; targetId: string; damage: number; position: Vec2 }
  | { kind: "kill"; actorId: string; targetId: string; xp: number; position: Vec2 }
  | { kind: "player_hit"; targetId: string; damage: number; position: Vec2 }
  | { kind: "level_up"; targetId: string; level: number }
  | { kind: "upgrade_offer"; targetId: string; options: string[]; deadlineTick: number }
  | { kind: "upgrade_chosen"; targetId: string; optionId: string; newLevel: number }
  | { kind: "down"; targetId: string; position: Vec2 }
  | { kind: "revive"; targetId: string; healerId: string; position: Vec2 }
  | { kind: "active_skill"; targetId: string; skill: string };

export interface WorldSimulationOptions {
  bounds?: WorldBounds;
  speed?: number;
  maxPlayers?: number;
  /** 地图种子（M3：半随机地图由种子驱动，文档 3.9）。 */
  seed?: number;
  /** 内容配置（M3：角色/武器/敌人/词缀/Boss/难度/救援/局长）。 */
  content?: {
    character: CharacterConfig;
    /** Selectable character pool; character remains the default spawn config. */
    characters?: CharacterConfig[];
    weapon: WeaponConfig;
    /** 所有可用武器（副武器由升级解锁）。 */
    weapons?: WeaponConfig[];
    enemy: EnemyConfig;
    /** 敌人类型池（M3：多敌人类型，spawnEnemyOfType 按 id 解析）。 */
    enemies?: EnemyConfig[];
    upgrades?: UpgradeConfig[];
    affixes?: Affix[];
    boss?: BossConfig;
    difficulty?: DifficultyScale;
    rescue?: RescueConfig;
  };
}

export interface WorldSimulation {
  readonly bounds: WorldBounds;
  readonly playerSpeed: number;
  readonly mapObstacles: ReadonlyArray<Obstacle>;
  players: ReadonlyMap<string, WorldPlayer>;
  enemies: ReadonlyMap<string, WorldEnemy>;
  projectiles: ReadonlyMap<string, WorldProjectile>;
  /** 加入玩家，返回其权威实体（出生在出生区，防重叠暂不处理）。 */
  addPlayer(sessionId: string, position?: Vec2): WorldPlayer;
  removePlayer(sessionId: string): boolean;
  getPlayer(sessionId: string): WorldPlayer | undefined;
  /**
   * 应用一次客户端输入（在 tick 前调用）。
   * seq 非递增（迟到/重复）时丢弃，不更新 lastProcessedSeq（文档 7.3/6.2 命令序号）。
   * @returns true 表示输入被接受；false 表示被丢弃（非法或过期）。
   */
  applyInput(sessionId: string, input: WorldInput): boolean;
  /** 清空玩家输入（断线时调用，文档 3.5）。 */
  clearInput(sessionId: string): boolean;
  /** 手动生成一个敌人（默认追逐者，出生在边界边缘随机位置）。@returns 生成的敌人或 undefined（达到上限）。 */
  spawnEnemy(): WorldEnemy | undefined;
  /** 生成指定类型敌人（M3 波次/召唤/精英）。 */
  spawnEnemyOfType(
    typeId: string,
    opts?: { affixIds?: string[]; position?: Vec2 },
  ): WorldEnemy | undefined;
  /** 清理死亡敌人与过期投射物，供房间结算/重连重建时调用。 */
  resetCombatEntities(): void;
  /**
   * 推进一帧权威模拟：移动玩家、攻击发射、投射物飞行、敌人 AI、命中伤害、经验分配、升级超时。
   * @returns 本帧产生的战斗事件列表。
   */
  step(): CombatEvent[];
  /**
   * 玩家选择升级项（M2-02，服务端判定，文档 3.7）。
   * @returns true 表示选择被接受并已应用效果。
   */
  chooseUpgrade(sessionId: string, optionId: string): boolean;
  /** M3：玩家触发主动技能（守卫护盾/游侠冲刺）。 */
  triggerActiveSkill(sessionId: string): boolean;
  /** M3：玩家开始救援倒地队友。 */
  startRevive(healerId: string, targetId: string): boolean;
  /** M3：取消救援。 */
  cancelRevive(healerId: string, targetId: string): void;
  /** 单人自救（文档 3.5：单人模式允许每局一次自救，便于独立测试）。 */
  selfRevive(sessionId: string): boolean;
}

/** 敌人数量硬上限（文档 12.1：普通/精英敌人约 150，M3 起由局长配置指定）。 */
export const MAX_ENEMIES = 150;
/** 投射物硬上限（文档 12.1：约 300，M3 起由局长配置指定）。 */
export const MAX_PROJECTILES = 300;
/** 敌人出生距最近玩家的最小安全距离（px，文档 3.9）。 */
export const ENEMY_SPAWN_SAFE_DISTANCE = 260;
/** 敌人出生间距边界偏移（px）。 */
export const ENEMY_SPAWN_EDGE_PAD = 40;
/** 客户端战斗视口尺寸；敌人沿存活玩家的视口外缘生成。 */
const ENEMY_SPAWN_VIEWPORT = { width: 1280, height: 720 } as const;
/** 敌人接触伤害判定间隔（ms，避免每 tick 全额扣除）。 */
const ENEMY_CONTACT_TICK_MS = 500;
/** 环刃轨道的固定时间步（与权威 tick 50ms 一致）。 */
const SIMULATION_TICK_MS = 50;
const ORBITING_BLADE_WEAPON_ID = "weapon_orbiting_blade";
/** Boss 施法预警窗口（ms，M3-03：施法前同步 casting 状态供客户端圈示，≥500ms 可反应，文档 4.4）。 */
export const BOSS_CAST_WINDUP_MS = 800;

/** 种子随机数生成器（mulberry32，文档 6.6：权威随机禁用 Math.random）。 */
export function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  if (s === 0) {
    s = 0x9e3779b9;
  }
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createWorldSimulation(options: WorldSimulationOptions = {}): WorldSimulation {
  const bounds: WorldBounds = options.bounds ?? { ...DEFAULT_MAP_BOUNDS };
  const playerSpeed = options.speed ?? DEFAULT_PLAYER_SPEED;
  const maxPlayers = options.maxPlayers ?? 4;

  if (!(bounds.width > 0) || !(bounds.height > 0)) {
    throw new Error("[world] 世界边界宽高必须为正");
  }
  if (!(maxPlayers > 0)) {
    throw new Error("[world] maxPlayers 必须为正");
  }

  // 内容配置：未显式传入时仍要求显式（由房间注入）；测试可传
  const content = options.content;

  const players = new Map<string, WorldPlayer>();
  const enemies = new Map<string, WorldEnemy>();
  const projectiles = new Map<string, WorldProjectile>();
  const rng = createSeededRng(options.seed ?? 1);

  // M3 半随机地图（种子驱动，出生区/Boss 区可达，文档 3.9）
  const { obstacles, config: mapConfig } = generateMap(options.seed ?? 1, bounds);

  let enemySeq = 0;
  let projectileSeq = 0;
  // 权威 tick 计数（文档 6.3：升级超时等按 tick 推进）
  let currentTick = 0;
  // 接触伤害冷却（按敌人 id 记录上次判定 tick 累计时间）
  const contactCooldown = new Map<string, number>();
  /** 下一次允许命中的 tick：每把环刃对每个敌人独立计时。 */
  const orbitHitCooldown = new Map<string, number>();
  /** 每位玩家的连续轨道相位；角速度变化只影响后续推进量。 */
  const orbitTracks = new Map<string, OrbitTrackState>();
  // 精英词缀引用（按 id）
  const affixById = new Map((content?.affixes ?? []).map((a) => [a.id, a]));
  // 敌人类型引用
  const enemyTypes = new Map<string, EnemyConfig>();
  // 默认敌人类型（M2 兼容）
  const defaultEnemy = content?.enemy;
  // 角色引用
  const characters = new Map<string, CharacterConfig>();
  // 武器引用
  const weapons = new Map<string, WeaponConfig>();
  const rescue = content?.rescue;
  const difficulty = content?.difficulty;
  const boss = content?.boss;

  const clearPlayerOrbit = (sessionId: string): void => {
    orbitTracks.delete(sessionId);
    for (const [projectileId, projectile] of projectiles) {
      if (projectile.ownerId === sessionId && projectile.weaponId === ORBITING_BLADE_WEAPON_ID) {
        projectiles.delete(projectileId);
      }
    }
    for (const key of orbitHitCooldown.keys()) {
      if (key.startsWith(`orbit_${sessionId}_`)) {
        orbitHitCooldown.delete(key);
      }
    }
  };

  /** 注册内容：敌人类型池（含默认敌人与 enemies 数组）。 */
  const registerContent = (): void => {
    if (content?.character) {
      characters.set(content.character.id, content.character);
    }
    for (const character of content?.characters ?? []) {
      characters.set(character.id, character);
    }
    if (content?.weapon) {
      weapons.set(content.weapon.id, content.weapon);
    }
    for (const weapon of content?.weapons ?? []) {
      weapons.set(weapon.id, weapon);
    }
    if (content?.enemy) {
      enemyTypes.set(content.enemy.id, content.enemy);
    }
    for (const e of content?.enemies ?? []) {
      enemyTypes.set(e.id, e);
    }
  };
  registerContent();

  /** 带障碍碰撞的移动：若下一位置与障碍重叠则退回原位置。 */
  const moveWithObstacles = (from: Vec2, dx: number, dy: number, radius: number): Vec2 => {
    const next = { x: from.x + dx, y: from.y + dy };
    const candidate = moveAndClamp(next, 0, 0, bounds, radius);
    for (const ob of obstacles) {
      const obCenter = { x: ob.x + ob.width / 2, y: ob.y + ob.height / 2 };
      if (
        circleOverlapsRect(candidate, radius, {
          x: ob.x,
          y: ob.y,
          width: ob.width,
          height: ob.height,
        })
      ) {
        void obCenter;
        // 撞上障碍：尝试仅沿 x 或仅沿 y 滑动（基本滑墙）
        const xOnly = moveAndClamp({ x: from.x + dx, y: from.y }, 0, 0, bounds, radius);
        const yOnly = moveAndClamp({ x: from.x, y: from.y + dy }, 0, 0, bounds, radius);
        if (
          !circleOverlapsRect(xOnly, radius, {
            x: ob.x,
            y: ob.y,
            width: ob.width,
            height: ob.height,
          })
        ) {
          return xOnly;
        }
        if (
          !circleOverlapsRect(yOnly, radius, {
            x: ob.x,
            y: ob.y,
            width: ob.width,
            height: ob.height,
          })
        ) {
          return yOnly;
        }
        return from;
      }
    }
    return candidate;
  };

  /** 角色基础属性（含被动技能应用，M3）。 */
  const getCharacterStats = (
    characterId: string,
  ): { maxHp: number; moveSpeed: number; radius: number; projectileSpeedPercent: number } => {
    const base = characters.get(characterId) ?? content?.character;
    const passive = base?.passive;
    return {
      maxHp: (base?.base.maxHp ?? 100) * (1 + (passive?.maxHpPercent ?? 0) / 100),
      moveSpeed:
        (base?.base.moveSpeed ?? playerSpeed) * (1 + (passive?.moveSpeedPercent ?? 0) / 100),
      radius: base?.base.radius ?? PLAYER_RADIUS,
      projectileSpeedPercent: passive?.projectileSpeedPercent ?? 0,
    };
  };

  /** 角色主动技能配置。 */
  const getActiveSkill = (characterId: string): CharacterConfig["active"] => {
    return characters.get(characterId)?.active;
  };

  const addPlayer = (sessionId: string, position?: Vec2): WorldPlayer => {
    if (players.size >= maxPlayers) {
      throw new Error(`[world] 房间已满（maxPlayers=${maxPlayers}）`);
    }
    if (players.has(sessionId)) {
      return players.get(sessionId)!;
    }
    const stats = getCharacterStats(content?.character.id ?? "ranger");
    const maxHp = stats.maxHp;
    const player: WorldPlayer = {
      sessionId,
      characterId: content?.character.id ?? "ranger",
      weaponId: content?.weapon.id ?? "weapon_crossbow",
      position: position ?? { ...mapConfig.spawn },
      radius: stats.radius,
      lastProcessedSeq: 0,
      currentInput: null,
      hp: maxHp,
      maxHp,
      level: 1,
      exp: 0,
      xpToNext: xpForNextLevel(1),
      attackCooldownMs: 0,
      kills: 0,
      damageDealt: 0,
      damageTaken: 0,
      upgrades: new Map<string, number>(),
      pendingUpgrade: null,
      activeCooldownMs: 0,
      shieldRemaining: 0,
      shieldRemainingMs: 0,
      dashRemainingMs: 0,
      dashDir: { x: 0, y: 0 },
      downed: false,
      downCount: 0,
      invincibleMs: 0,
      revivingBy: null,
      reviveProgressMs: 0,
      revivesGiven: 0,
      selfReviveUsed: false,
    };
    players.set(sessionId, player);
    return player;
  };

  const removePlayer = (sessionId: string): boolean => {
    const removed = players.delete(sessionId);
    if (!removed) {
      return false;
    }
    for (const [projectileId, projectile] of projectiles) {
      if (projectile.ownerId === sessionId) {
        projectiles.delete(projectileId);
      }
    }
    clearPlayerOrbit(sessionId);
    return true;
  };

  const getPlayer = (sessionId: string): WorldPlayer | undefined => players.get(sessionId);

  const clearInput = (sessionId: string): boolean => {
    const player = players.get(sessionId);
    if (!player) {
      return false;
    }
    player.currentInput = null;
    return true;
  };

  const applyInput = (sessionId: string, input: WorldInput): boolean => {
    const player = players.get(sessionId);
    if (!player) {
      return false;
    }
    if (
      !Number.isFinite(input.seq) ||
      !Number.isFinite(input.moveX) ||
      !Number.isFinite(input.moveY) ||
      !Number.isFinite(input.aimX) ||
      !Number.isFinite(input.aimY) ||
      !Number.isFinite(input.buttons)
    ) {
      return false;
    }
    if (input.seq <= player.lastProcessedSeq) {
      return false;
    }
    player.currentInput = {
      moveX: input.moveX,
      moveY: input.moveY,
      aimX: input.aimX,
      aimY: input.aimY,
      buttons: input.buttons,
    };
    player.lastProcessedSeq = input.seq;
    return true;
  };

  /** 计算敌人出生位置（存活玩家视口外缘，避开玩家安全距离与障碍）。 */
  const pickSpawnEdge = (): Vec2 | undefined => {
    const livingPlayers = [...players.values()].filter((player) => player.hp > 0 && !player.downed);
    if (livingPlayers.length === 0) {
      return undefined;
    }

    const minX = bounds.x + ENEMY_SPAWN_EDGE_PAD;
    const maxX = bounds.x + bounds.width - ENEMY_SPAWN_EDGE_PAD;
    const minY = bounds.y + ENEMY_SPAWN_EDGE_PAD;
    const maxY = bounds.y + bounds.height - ENEMY_SPAWN_EDGE_PAD;
    const halfWidth = ENEMY_SPAWN_VIEWPORT.width / 2;
    const halfHeight = ENEMY_SPAWN_VIEWPORT.height / 2;

    for (let attempt = 0; attempt < 12; attempt += 1) {
      const anchor = livingPlayers[Math.floor(rng() * livingPlayers.length)]!;
      const edge = Math.floor(rng() * 4);
      const horizontalOffset = (rng() * 2 - 1) * halfWidth;
      const verticalOffset = (rng() * 2 - 1) * halfHeight;
      let pos: Vec2;
      switch (edge) {
        case 0:
          pos = {
            x: anchor.position.x + horizontalOffset,
            y: anchor.position.y - halfHeight - ENEMY_SPAWN_EDGE_PAD,
          };
          break;
        case 1:
          pos = {
            x: anchor.position.x + halfWidth + ENEMY_SPAWN_EDGE_PAD,
            y: anchor.position.y + verticalOffset,
          };
          break;
        case 2:
          pos = {
            x: anchor.position.x + horizontalOffset,
            y: anchor.position.y + halfHeight + ENEMY_SPAWN_EDGE_PAD,
          };
          break;
        default:
          pos = {
            x: anchor.position.x - halfWidth - ENEMY_SPAWN_EDGE_PAD,
            y: anchor.position.y + verticalOffset,
          };
          break;
      }

      pos = {
        x: Math.min(Math.max(pos.x, minX), maxX),
        y: Math.min(Math.max(pos.y, minY), maxY),
      };
      const overlapsObstacle = obstacles.some((obstacle) =>
        circleOverlapsRect(pos, 30, {
          x: obstacle.x,
          y: obstacle.y,
          width: obstacle.width,
          height: obstacle.height,
        }),
      );
      if (overlapsObstacle) {
        continue;
      }
      const tooCloseToPlayer = [...players.values()].some(
        (player) =>
          Math.hypot(pos.x - player.position.x, pos.y - player.position.y) <
          ENEMY_SPAWN_SAFE_DISTANCE,
      );
      if (!tooCloseToPlayer) {
        return pos;
      }
    }
    return undefined;
  };

  /**
   * 生成指定类型敌人。
   * 多人难度：生命倍率 = 1 + hpScale*(n-1)（文档 3.6）。
   * 精英词缀：hp/speed/damage/xp 按词缀倍率叠加。
   */
  const spawnEnemyOfType = (
    typeId: string,
    opts: { affixIds?: string[]; position?: Vec2 } = {},
  ): WorldEnemy | undefined => {
    if (enemies.size >= MAX_ENEMIES) {
      return undefined;
    }
    // Boss：从 boss 配置构建（类型 id 匹配 boss.id）
    const isBoss = boss?.id === typeId;
    const cfg = isBoss
      ? undefined
      : (enemyTypes.get(typeId) ?? (typeId === defaultEnemy?.id ? defaultEnemy : undefined));
    if (!isBoss && !cfg) {
      return undefined;
    }
    let pos = opts.position;
    if (!pos) {
      pos = pickSpawnEdge();
      if (!pos) {
        return undefined;
      }
    }
    const enemyBase = isBoss ? boss!.base : cfg!.base;
    const n = Math.max(1, players.size);
    const hpScale = 1 + enemyBase.hpScalePerExtraPlayer * (n - 1);
    const affixIds = opts.affixIds ?? [];
    let hpMul = 1;
    let speedMul = 1;
    let dmgMul = 1;
    let xpMul = 1;
    for (const aid of affixIds) {
      const affix = affixById.get(aid);
      if (affix) {
        hpMul *= affix.hpMultiplier;
        speedMul *= affix.speedMultiplier;
        dmgMul *= affix.damageMultiplier;
        xpMul *= affix.xpMultiplier;
      }
    }
    // Boss 生命按多人难度缩放（Boss 倍率单独配置，文档 3.6）
    const bossHpScale = isBoss ? 1 + (difficulty?.bossHpPerExtraPlayer ?? 0.75) * (n - 1) : 1;
    const id = `e_${enemySeq++}`;
    const enemy: WorldEnemy = {
      id,
      typeId: isBoss ? boss!.id : cfg!.id,
      position: pos,
      hp: enemyBase.maxHp * hpScale * hpMul * bossHpScale,
      maxHp: enemyBase.maxHp * hpScale * hpMul * bossHpScale,
      radius: enemyBase.radius,
      moveSpeed: enemyBase.moveSpeed * speedMul,
      contactDamage: enemyBase.contactDamage * dmgMul,
      xpValue: Math.round(enemyBase.xpValue * xpMul),
      behaviorType: isBoss ? "boss" : cfg!.behavior.type,
      affixIds,
      aiState: "idle",
      aiTimerMs: isBoss ? 1000 : 0,
      slowRemainingMs: 0,
      slowPercent: 0,
    };
    enemies.set(id, enemy);
    return enemy;
  };

  const spawnEnemy = (): WorldEnemy | undefined => {
    return spawnEnemyOfType(defaultEnemy?.id ?? "enemy_chaser");
  };

  const resetCombatEntities = (): void => {
    enemies.clear();
    projectiles.clear();
    contactCooldown.clear();
    orbitHitCooldown.clear();
    orbitTracks.clear();
  };

  /** 已选升级的效果合计（每级增量 × 等级）。 */
  const getUpgradeEffects = (
    player: WorldPlayer,
  ): {
    maxHp: number;
    moveSpeed: number;
    damage: number;
    cooldownMs: number;
    projectileSpeed: number;
    pierce: number;
    extraProjectiles: number;
    killHeal: number;
    range: number;
    knockback: number;
    slowPercent: number;
    slowDurationMs: number;
    reviveSpeedPercent: number;
    reviveHealPercent: number;
    hitShieldAbsorb: number;
    critChancePercent: number;
    critMultiplierPercent: number;
    orbitBladeCount: number;
    orbitBladeDamage: number;
    orbitBladeRadius: number;
    orbitBladeSize: number;
    orbitBladeSpeed: number;
    orbitBladeHitCooldownMs: number;
  } => {
    const acc = {
      maxHp: 0,
      moveSpeed: 0,
      damage: 0,
      cooldownMs: 0,
      projectileSpeed: 0,
      pierce: 0,
      extraProjectiles: 0,
      killHeal: 0,
      range: 0,
      knockback: 0,
      slowPercent: 0,
      slowDurationMs: 0,
      reviveSpeedPercent: 0,
      reviveHealPercent: 0,
      hitShieldAbsorb: 0,
      critChancePercent: 0,
      critMultiplierPercent: 0,
      orbitBladeCount: 0,
      orbitBladeDamage: 0,
      orbitBladeRadius: 0,
      orbitBladeSize: 0,
      orbitBladeSpeed: 0,
      orbitBladeHitCooldownMs: 0,
    };
    const upgrades = content?.upgrades ?? [];
    for (const [id, level] of player.upgrades) {
      const cfg = upgrades.find((u) => u.id === id);
      if (!cfg) {
        continue;
      }
      const e = cfg.effect;
      acc.maxHp += (e.maxHp ?? 0) * level;
      acc.moveSpeed += (e.moveSpeed ?? 0) * level;
      acc.damage += (e.damage ?? 0) * level;
      acc.cooldownMs += (e.cooldownMs ?? 0) * level;
      acc.projectileSpeed += (e.projectileSpeed ?? 0) * level;
      acc.pierce += (e.pierce ?? 0) * level;
      acc.extraProjectiles += (e.extraProjectiles ?? 0) * level;
      acc.killHeal += (e.killHeal ?? 0) * level;
      acc.range += (e.range ?? 0) * level;
      acc.knockback += (e.knockback ?? 0) * level;
      acc.slowPercent += (e.slowPercent ?? 0) * level;
      acc.slowDurationMs += (e.slowDurationMs ?? 0) * level;
      acc.reviveSpeedPercent += (e.reviveSpeedPercent ?? 0) * level;
      acc.reviveHealPercent += (e.reviveHealPercent ?? 0) * level;
      acc.hitShieldAbsorb += (e.hitShieldAbsorb ?? 0) * level;
      acc.critChancePercent += (e.critChancePercent ?? 0) * level;
      acc.critMultiplierPercent += (e.critMultiplierPercent ?? 0) * level;
      acc.orbitBladeCount += (e.orbitBladeCount ?? 0) * level;
      acc.orbitBladeDamage += (e.orbitBladeDamage ?? 0) * level;
      acc.orbitBladeRadius += (e.orbitBladeRadius ?? 0) * level;
      acc.orbitBladeSize += (e.orbitBladeSize ?? 0) * level;
      acc.orbitBladeSpeed += (e.orbitBladeSpeed ?? 0) * level;
      acc.orbitBladeHitCooldownMs += (e.orbitBladeHitCooldownMs ?? 0) * level;
    }
    return acc;
  };

  /** 玩家实际移动速度（角色基础×被动 + 升级加成）。 */
  const getPlayerMoveSpeed = (player: WorldPlayer): number => {
    const stats = getCharacterStats(player.characterId);
    return stats.moveSpeed + getUpgradeEffects(player).moveSpeed;
  };

  /** 角色被动投射物速度加成（百分比）。 */
  const getCharacterProjectileBonus = (player: WorldPlayer): number => {
    return getCharacterStats(player.characterId).projectileSpeedPercent;
  };

  /** 实际最大生命（角色被动 + 升级加成）。 */
  const getMaxHp = (player: WorldPlayer): number => {
    const stats = getCharacterStats(player.characterId);
    return stats.maxHp + getUpgradeEffects(player).maxHp;
  };

  /** 按权重从候选中选一个升级项（种子随机，文档 6.6）。 */
  const pickWeighted = (candidates: UpgradeConfig[], rngFn: () => number): UpgradeConfig => {
    const total = candidates.reduce((sum, c) => sum + c.weight, 0);
    let roll = rngFn() * total;
    for (const c of candidates) {
      roll -= c.weight;
      if (roll <= 0) {
        return c;
      }
    }
    return candidates[candidates.length - 1]!;
  };

  /**
   * 为玩家生成 3 个合法升级选项（文档 3.7/3.8 约束：maxLevel/前置/互斥/权重）。
   * 无合法候选时返回空列表（全满级），调用方不应生成待选。
   */
  const generateUpgradeOptions = (player: WorldPlayer): string[] => {
    const pool = content?.upgrades ?? [];
    if (pool.length === 0) {
      return [];
    }
    const owned = player.upgrades;
    const candidates = pool.filter((u) => {
      const level = owned.get(u.id) ?? 0;
      if (level >= u.maxLevel) {
        return false; // 已达最大等级
      }
      if (u.prereq) {
        const prereqLevel = owned.get(u.prereq.upgradeId) ?? 0;
        if (prereqLevel < u.prereq.level) {
          return false; // 前置未满足
        }
      }
      for (const ex of u.mutuallyExclusiveWith ?? []) {
        if ((owned.get(ex) ?? 0) > 0) {
          return false; // 与已拥有升级互斥
        }
      }
      // 武器/技能专属升级只进入对应构筑，避免弩玩家抽到无效卡。
      const tags = new Set(u.tags);
      if (
        tags.has("orbit") &&
        u.id !== "up_orbit_blade" &&
        (owned.get("up_orbit_blade") ?? 0) < 1
      ) {
        return false;
      }
      if (tags.has("crossbow") && player.weaponId !== "weapon_crossbow") {
        return false;
      }
      if (tags.has("boomerang") && player.weaponId !== "weapon_boomerang") {
        return false;
      }
      if (tags.has("arcane") && player.weaponId !== "weapon_arcane_pulse") {
        return false;
      }
      return true;
    });
    const count = Math.min(3, candidates.length);
    const chosen = new Set<string>();
    const remaining = [...candidates];
    // 新技能核心在解锁前固定占一个选项，避免常驻副技能因随机池过大而长期不可见。
    const unlock = remaining.find(
      (candidate) => candidate.tags.includes("unlock") && (owned.get(candidate.id) ?? 0) === 0,
    );
    if (unlock && chosen.size < count) {
      chosen.add(unlock.id);
      remaining.splice(remaining.indexOf(unlock), 1);
    }
    while (chosen.size < count && remaining.length > 0) {
      const pick = pickWeighted(remaining, rng);
      remaining.splice(remaining.indexOf(pick), 1);
      chosen.add(pick.id);
    }
    return [...chosen];
  };

  /** 生成待选升级（超时自动选推荐项 = 权重最高候选）。 */
  const offerUpgrade = (player: WorldPlayer, events: CombatEvent[]): void => {
    const options = generateUpgradeOptions(player);
    if (options.length === 0) {
      return;
    }
    const pool = content?.upgrades ?? [];
    const candidates = pool.filter((u) => options.includes(u.id));
    const recommend = candidates.reduce(
      (best, c) => (c.weight > best.weight ? c : best),
      candidates[0]!,
    );
    const pending: PendingUpgrade = {
      options,
      recommend: recommend.id,
      deadlineTick: currentTick + Math.ceil(UPGRADE_CHOICE_TIMEOUT_MS / 50),
    };
    player.pendingUpgrade = pending;
    events.push({
      kind: "upgrade_offer",
      targetId: player.sessionId,
      options,
      deadlineTick: pending.deadlineTick,
    });
  };

  /** 应用一项升级效果到玩家（M2-02/M3）。@returns 是否已应用。 */
  const applyUpgrade = (player: WorldPlayer, upgradeId: string): boolean => {
    const cfg = (content?.upgrades ?? []).find((u) => u.id === upgradeId);
    if (!cfg) {
      return false;
    }
    const level = (player.upgrades.get(upgradeId) ?? 0) + 1;
    if (level > cfg.maxLevel) {
      return false;
    }
    player.upgrades = new Map(player.upgrades).set(upgradeId, level);
    const e = cfg.effect;
    if (e.maxHp) {
      player.maxHp = getMaxHp(player);
      player.hp = Math.min(player.maxHp, player.hp + e.maxHp); // 升级同步回复等量生命
    }
    return true;
  };

  /** 玩家选择升级（服务端判定，文档 3.7；commandId 幂等由房间层处理）。 */
  const chooseUpgrade = (sessionId: string, optionId: string): boolean => {
    const player = players.get(sessionId);
    if (!player || !player.pendingUpgrade) {
      return false;
    }
    if (!player.pendingUpgrade.options.includes(optionId)) {
      return false;
    }
    player.pendingUpgrade = null;
    if (!applyUpgrade(player, optionId)) {
      return false;
    }
    return true;
  };

  /** 升级超时自动选择推荐项（文档 3.7：12 秒，避免挂机阻塞）。 */
  const resolveExpiredUpgrades = (events: CombatEvent[]): void => {
    for (const player of players.values()) {
      const pending = player.pendingUpgrade;
      if (pending && currentTick >= pending.deadlineTick) {
        player.pendingUpgrade = null;
        applyUpgrade(player, pending.recommend);
        events.push({
          kind: "upgrade_chosen",
          targetId: player.sessionId,
          optionId: pending.recommend,
          newLevel: player.upgrades.get(pending.recommend) ?? 0,
        });
      }
    }
  };

  /** 判定圆形相交（文档 6.6 圆形碰撞）。 */
  const circlesOverlap = (
    a: { position: Vec2; radius: number },
    b: { position: Vec2; radius: number },
  ): boolean => {
    const dx = a.position.x - b.position.x;
    const dy = a.position.y - b.position.y;
    const r = a.radius + b.radius;
    return dx * dx + dy * dy <= r * r;
  };

  /** 线段-圆扫掠碰撞（M3：高速投射物不跳过目标）。 */
  const segmentOverlapsCircle = (
    from: Vec2,
    to: Vec2,
    target: { position: Vec2; radius: number },
    projectileRadius: number,
  ): boolean => {
    const r = target.radius + projectileRadius;
    const segX = to.x - from.x;
    const segY = to.y - from.y;
    const lenSq = segX * segX + segY * segY;
    if (lenSq === 0) {
      return circlesOverlap({ position: from, radius: projectileRadius }, target);
    }
    const t = Math.max(
      0,
      Math.min(
        1,
        ((target.position.x - from.x) * segX + (target.position.y - from.y) * segY) / lenSq,
      ),
    );
    const closestX = from.x + segX * t;
    const closestY = from.y + segY * t;
    const dx = closestX - target.position.x;
    const dy = closestY - target.position.y;
    return dx * dx + dy * dy <= r * r;
  };

  /** 玩家受击（护盾/无敌/倒地判定，M3）。 */
  const damagePlayer = (
    player: WorldPlayer,
    damage: number,
    events: CombatEvent[],
    sourceName: string,
  ): void => {
    if (player.downed || player.invincibleMs > 0) {
      return;
    }
    let dmg = damage;
    // 护盾吸收（守卫主动技能/受击护盾升级）
    if (player.shieldRemaining > 0) {
      const absorbed = Math.min(player.shieldRemaining, dmg);
      player.shieldRemaining -= absorbed;
      dmg -= absorbed;
      if (dmg <= 0) {
        return;
      }
    }
    const effects = getUpgradeEffects(player);
    if (effects.hitShieldAbsorb > 0) {
      const absorbed = Math.min(effects.hitShieldAbsorb, dmg);
      dmg -= absorbed;
      if (dmg <= 0) {
        return;
      }
    }
    player.hp = Math.max(0, player.hp - dmg);
    player.damageTaken += dmg;
    if (player.hp <= 0) {
      // M3 倒地：不立即死亡，进入倒地等待救援
      player.hp = 0;
      player.downed = true;
      player.downCount += 1;
      player.reviveProgressMs = 0;
      player.revivingBy = null;
      clearPlayerOrbit(player.sessionId);
      events.push({ kind: "down", targetId: player.sessionId, position: { ...player.position } });
      return;
    }
    events.push({
      kind: "player_hit",
      targetId: player.sessionId,
      damage: dmg,
      position: { ...player.position },
    });
    void sourceName;
  };

  /** 敌人受击（玩家投射物命中，含暴击/击退/减速，M3）。 */
  const damageEnemy = (
    enemy: WorldEnemy,
    baseDamage: number,
    ownerPlayer: WorldPlayer | undefined,
    projectile: WorldProjectile,
    events: CombatEvent[],
  ): { crit: boolean } => {
    const effects = getUpgradeEffects(ownerPlayer ?? ({} as WorldPlayer));
    const charBase = ownerPlayer ? characters.get(ownerPlayer.characterId)?.base : undefined;
    const critChance = (charBase?.critChancePercent ?? 5) + effects.critChancePercent;
    const critMultiplier = (charBase?.critMultiplierPercent ?? 150) + effects.critMultiplierPercent;
    const isCrit = ownerPlayer !== undefined && rng() * 100 < critChance;
    const finalDamage = Math.max(1, Math.round(baseDamage * (isCrit ? critMultiplier / 100 : 1)));
    const dmg = Math.min(finalDamage, enemy.hp);
    enemy.hp = Math.max(0, enemy.hp - finalDamage);
    // 击退（M3 升级）
    if (effects.knockback > 0) {
      const dx = enemy.position.x - projectile.position.x;
      const dy = enemy.position.y - projectile.position.y;
      const len = Math.hypot(dx, dy) || 1;
      const kb = Math.min(effects.knockback, 60);
      enemy.position = {
        x: enemy.position.x + (dx / len) * kb,
        y: enemy.position.y + (dy / len) * kb,
      };
    }
    // 减速（M3 升级：穿透+命中减速联动）
    if (effects.slowPercent > 0 && effects.slowDurationMs > 0) {
      enemy.slowRemainingMs = Math.max(enemy.slowRemainingMs, effects.slowDurationMs);
      enemy.slowPercent = Math.max(enemy.slowPercent, effects.slowPercent);
    }
    events.push({
      kind: "hit",
      actorId: projectile.ownerId,
      targetId: enemy.id,
      damage: dmg,
      position: { ...enemy.position },
    });
    if (ownerPlayer) {
      ownerPlayer.damageDealt += dmg;
    }
    return { crit: isCrit };
  };

  /** 完成玩家击杀结算，供普通投射物与环刃共用。 */
  const finishPlayerKill = (
    enemy: WorldEnemy,
    ownerPlayer: WorldPlayer,
    events: CombatEvent[],
  ): void => {
    const xp = enemy.xpValue;
    enemies.delete(enemy.id);
    contactCooldown.delete(enemy.id);
    for (const key of orbitHitCooldown.keys()) {
      if (key.endsWith(`:${enemy.id}`)) {
        orbitHitCooldown.delete(key);
      }
    }
    ownerPlayer.kills += 1;
    const heal = getUpgradeEffects(ownerPlayer).killHeal;
    if (heal > 0 && ownerPlayer.hp > 0) {
      ownerPlayer.hp = Math.min(ownerPlayer.maxHp, ownerPlayer.hp + heal);
    }
    grantTeamXp(xp, ownerPlayer.sessionId, events);
    events.push({
      kind: "kill",
      actorId: ownerPlayer.sessionId,
      targetId: enemy.id,
      xp,
      position: { ...enemy.position },
    });
  };

  /** 同步常驻环刃的位置、数量与权威伤害。 */
  const syncOrbitingBlades = (events: CombatEvent[]): void => {
    const weapon = weapons.get(ORBITING_BLADE_WEAPON_ID);
    if (!weapon || weapon.behavior.type !== "orbit") {
      return;
    }

    const activeIds = new Set<string>();
    for (const player of players.values()) {
      if (player.downed || player.hp <= 0) {
        orbitTracks.delete(player.sessionId);
        continue;
      }
      const effects = getUpgradeEffects(player);
      const count = Math.max(0, Math.floor(effects.orbitBladeCount));
      if (count === 0) {
        orbitTracks.delete(player.sessionId);
        continue;
      }
      const radius = weapon.behavior.orbitRadius + effects.orbitBladeRadius;
      const angularSpeed = weapon.behavior.angularSpeed + effects.orbitBladeSpeed;
      const bladeRadius = weapon.base.projectileRadius + effects.orbitBladeSize;
      const damage = weapon.base.damage + effects.orbitBladeDamage;
      const hitIntervalMs = Math.max(
        150,
        weapon.behavior.hitIntervalMs + effects.orbitBladeHitCooldownMs,
      );
      const cooldownTicks = Math.max(1, Math.ceil(hitIntervalMs / SIMULATION_TICK_MS));
      const previousTrack = orbitTracks.get(player.sessionId);
      const topologyChanged =
        previousTrack === undefined ||
        previousTrack.count !== count ||
        previousTrack.radius !== radius;
      const phase =
        previousTrack === undefined
          ? 0
          : previousTrack.phase + angularSpeed * (SIMULATION_TICK_MS / 1000);
      orbitTracks.set(player.sessionId, { phase, count, radius });

      for (let index = 0; index < count; index += 1) {
        const id = `orbit_${player.sessionId}_${index}`;
        activeIds.add(id);
        const nextPosition = orbitBladePosition(
          player.position,
          index,
          count,
          0,
          radius,
          angularSpeed,
          phase,
        );
        let blade = projectiles.get(id);
        if (!blade) {
          if (projectiles.size >= MAX_PROJECTILES) {
            const oldestNonOrbit = [...projectiles.entries()].find(
              ([, projectile]) => projectile.weaponId !== ORBITING_BLADE_WEAPON_ID,
            );
            if (!oldestNonOrbit) {
              continue;
            }
            projectiles.delete(oldestNonOrbit[0]);
          }
          blade = {
            id,
            ownerId: player.sessionId,
            ownerType: "player",
            weaponId: ORBITING_BLADE_WEAPON_ID,
            position: nextPosition,
            prevPosition: nextPosition,
            velocity: { x: 0, y: 0 },
            damage,
            rangeLeft: Number.POSITIVE_INFINITY,
            pierceLeft: Number.MAX_SAFE_INTEGER,
            radius: bladeRadius,
            returning: false,
            orbitIndex: index,
          };
          projectiles.set(id, blade);
        } else {
          blade.prevPosition = topologyChanged ? nextPosition : { ...blade.position };
          blade.position = nextPosition;
          blade.damage = damage;
          blade.radius = bladeRadius;
        }

        for (const enemy of [...enemies.values()]) {
          if (
            enemy.hp <= 0 ||
            !segmentOverlapsCircle(blade.prevPosition, blade.position, enemy, blade.radius)
          ) {
            continue;
          }
          const hitKey = `${id}:${enemy.id}`;
          if (currentTick < (orbitHitCooldown.get(hitKey) ?? 0)) {
            continue;
          }
          orbitHitCooldown.set(hitKey, currentTick + cooldownTicks);
          damageEnemy(enemy, damage, player, blade, events);
          if (enemy.hp <= 0) {
            finishPlayerKill(enemy, player, events);
          }
        }
      }
    }

    for (const [id, projectile] of projectiles) {
      if (projectile.weaponId === ORBITING_BLADE_WEAPON_ID && !activeIds.has(id)) {
        projectiles.delete(id);
        for (const key of orbitHitCooldown.keys()) {
          if (key.startsWith(`${id}:`)) {
            orbitHitCooldown.delete(key);
          }
        }
      }
    }
  };

  /** 经验分配：击杀经验归团队，不按最后一击分配（文档 3.7），存活玩家均分。 */
  const grantTeamXp = (xp: number, killerId: string, events: CombatEvent[]): void => {
    if (!Number.isFinite(xp) || xp <= 0) {
      return;
    }
    const alive = [...players.values()].filter((p) => p.hp > 0 && !p.downed);
    if (alive.length === 0) {
      return;
    }
    const share = Math.floor(xp / alive.length);
    for (const player of alive) {
      if (share <= 0) {
        break;
      }
      player.exp += share;
      while (player.exp >= player.xpToNext) {
        player.exp -= player.xpToNext;
        player.level += 1;
        // 多人难度：经验需求倍率 = 1 + 0.18*(n-1)（文档 3.6）
        const xpFactor =
          1 + (difficulty?.xpRequirementPerExtraPlayer ?? 0.18) * Math.max(0, players.size - 1);
        player.xpToNext = Math.round(xpForNextLevel(player.level) * xpFactor);
        events.push({ kind: "level_up", targetId: player.sessionId, level: player.level });
        // 升级后生成三选一选项（仅该玩家暂停，文档 3.7）
        offerUpgrade(player, events);
      }
    }
    void killerId;
  };

  /** 敌人 AI：追最近玩家（chaser 基础行为，所有类型共用）。 */
  const findNearestPlayer = (enemy: WorldEnemy): WorldPlayer | null => {
    let nearest: WorldPlayer | null = null;
    let nearestDist = Infinity;
    for (const player of players.values()) {
      if (player.downed) {
        continue;
      }
      const d = Math.hypot(
        player.position.x - enemy.position.x,
        player.position.y - enemy.position.y,
      );
      if (d < nearestDist) {
        nearestDist = d;
        nearest = player;
      }
    }
    return nearest;
  };

  /** 移动敌人（带减速与障碍）。 */
  const moveEnemy = (enemy: WorldEnemy, dx: number, dy: number): void => {
    const slowFactor = enemy.slowRemainingMs > 0 ? 1 - enemy.slowPercent / 100 : 1;
    const move = (enemy.moveSpeed * slowFactor * 50) / 1000;
    const len = Math.hypot(dx, dy) || 1;
    const next = moveWithObstacles(
      enemy.position,
      (dx / len) * move,
      (dy / len) * move,
      enemy.radius,
    );
    enemy.position = next;
  };

  /** 执行敌人行为（M3：五类 + 精英词缀提速）。 */
  const runEnemyBehavior = (enemy: WorldEnemy, events: CombatEvent[]): void => {
    void events; // 行为事件暂由命中等环节广播
    // 减速计时
    if (enemy.slowRemainingMs > 0) {
      enemy.slowRemainingMs = Math.max(0, enemy.slowRemainingMs - 50);
    }
    const target = findNearestPlayer(enemy);
    if (!target) {
      return;
    }
    const behavior = enemyTypes.get(enemy.typeId)?.behavior;

    // 辅助者：给范围内敌人治疗/加速（优先行为）
    if (behavior?.type === "support") {
      enemy.aiTimerMs -= 50;
      if (enemy.aiTimerMs <= 0) {
        enemy.aiTimerMs = behavior.healCooldownMs;
        for (const other of enemies.values()) {
          if (other.id === enemy.id) {
            continue;
          }
          if (circlesOverlap(enemy, other)) {
            const heal = Math.min(behavior.healAmount, other.maxHp - other.hp);
            other.hp += heal;
          }
        }
      }
      moveEnemy(enemy, target.position.x - enemy.position.x, target.position.y - enemy.position.y);
      return;
    }

    // 冲锋者：预警 → 直线冲锋 → 冷却
    if (behavior?.type === "charger") {
      if (enemy.aiState === "windup") {
        enemy.aiTimerMs -= 50;
        if (enemy.aiTimerMs <= 0) {
          enemy.aiState = "charging";
          enemy.aiTimerMs = 500; // 冲锋持续时间
        }
        return; // 预警时静止
      }
      if (enemy.aiState === "charging") {
        enemy.aiTimerMs -= 50;
        const dx = target.position.x - enemy.position.x;
        const dy = target.position.y - enemy.position.y;
        const len = Math.hypot(dx, dy) || 1;
        moveEnemy(
          enemy,
          (((dx / len) * behavior.chargeSpeed * 50) / 1000) * 20,
          (((dy / len) * behavior.chargeSpeed * 50) / 1000) * 20,
        );
        if (enemy.aiTimerMs <= 0) {
          enemy.aiState = "cooldown";
          enemy.aiTimerMs = behavior.cooldownMs;
        }
        return;
      }
      if (enemy.aiState === "cooldown") {
        enemy.aiTimerMs -= 50;
        if (enemy.aiTimerMs <= 0) {
          // 距离足够近才进入预警
          const d = Math.hypot(
            target.position.x - enemy.position.x,
            target.position.y - enemy.position.y,
          );
          if (d < behavior.chargeDistance) {
            enemy.aiState = "windup";
            enemy.aiTimerMs = behavior.windupMs;
            return;
          }
          moveEnemy(
            enemy,
            target.position.x - enemy.position.x,
            target.position.y - enemy.position.y,
          );
          return;
        }
        return;
      }
      // idle：靠近至冲锋距离
      const d = Math.hypot(
        target.position.x - enemy.position.x,
        target.position.y - enemy.position.y,
      );
      if (d < behavior.chargeDistance) {
        enemy.aiState = "windup";
        enemy.aiTimerMs = behavior.windupMs;
        return;
      }
      moveEnemy(enemy, target.position.x - enemy.position.x, target.position.y - enemy.position.y);
      return;
    }

    // 投射者：保持距离，周期发射慢速弹
    if (behavior?.type === "shooter") {
      const dx = target.position.x - enemy.position.x;
      const dy = target.position.y - enemy.position.y;
      const d = Math.hypot(dx, dy);
      enemy.aiTimerMs -= 50;
      if (enemy.aiTimerMs <= 0 && d < 900) {
        enemy.aiTimerMs = behavior.fireCooldownMs;
        // 发射敌人投射物
        if (projectiles.size < MAX_PROJECTILES) {
          const id = `p_${projectileSeq++}`;
          const len = d || 1;
          projectiles.set(id, {
            id,
            ownerId: enemy.id,
            ownerType: "enemy",
            weaponId: enemy.typeId,
            position: { ...enemy.position },
            prevPosition: { ...enemy.position },
            velocity: {
              x: (dx / len) * behavior.projectileSpeed,
              y: (dy / len) * behavior.projectileSpeed,
            },
            damage: behavior.projectileDamage,
            rangeLeft: 900,
            pierceLeft: 0,
            radius: behavior.projectileRadius,
            returning: false,
          });
        }
      }
      // 太近后退，太远接近
      if (d < behavior.preferredRange - 40) {
        moveEnemy(enemy, -dx, -dy);
      } else if (d > behavior.preferredRange + 60) {
        moveEnemy(enemy, dx, dy);
      }
      return;
    }

    // 坦克：低速接近 + 周期性重击（重击时伤害翻倍，由接触判定在 contactDamage 上实现）
    if (behavior?.type === "tank") {
      enemy.aiTimerMs -= 50;
      if (enemy.aiTimerMs <= 0) {
        enemy.aiTimerMs = behavior.heavyCooldownMs;
      }
      moveEnemy(enemy, target.position.x - enemy.position.x, target.position.y - enemy.position.y);
      return;
    }

    // 默认（chaser）：直线接近
    moveEnemy(enemy, target.position.x - enemy.position.x, target.position.y - enemy.position.y);
  };

  /**
   * 玩家攻击发射（M3：三种武器行为）。
   * - projectile：直线投射物（M2）；
   * - boomerang：飞出后返回，可二次命中；
   * - aura：角色周围周期范围伤害（不消耗投射物）。
   */
  const tryFire = (
    player: WorldPlayer,
    input: NonNullable<WorldPlayer["currentInput"]>,
    events: CombatEvent[],
  ): void => {
    if (!content) {
      return;
    }
    const attackBit = 1 << 0; // BUTTON_PRIMARY_ATTACK
    if ((input.buttons & attackBit) === 0) {
      return;
    }
    if (player.attackCooldownMs > 0) {
      return;
    }
    const weapon = weapons.get(player.weaponId) ?? content.weapon;
    const behavior = weapon.behavior;
    const effects = getUpgradeEffects(player);
    const base = weapon.base;
    const cooldownMs = Math.max(50, base.cooldownMs + effects.cooldownMs);

    if (behavior.type === "aura") {
      // 奥术脉冲：周期范围伤害（半径 = 配置 + 升级范围）
      const radius = behavior.radius + effects.range;
      let hit = false;
      for (const enemy of [...enemies.values()]) {
        if (circlesOverlap({ position: player.position, radius }, enemy)) {
          const res = damageEnemy(
            enemy,
            base.damage,
            player,
            {
              ownerId: player.sessionId,
              ownerType: "player",
              position: { ...player.position },
              radius: 0,
            } as WorldProjectile,
            events,
          );
          hit = true;
          void res;
        }
      }
      if (hit) {
        player.attackCooldownMs = behavior.intervalMs;
        events.push({
          kind: "shot",
          actorId: player.sessionId,
          position: { ...player.position },
          aim: { x: 0, y: 0 },
        });
      }
      return;
    }

    if (behavior.type === "orbit") {
      return;
    }

    // projectile / boomerang 需要瞄准方向
    const aim = normalizeMovement(input.aimX, input.aimY);
    if (aim.x === 0 && aim.y === 0) {
      return;
    }
    if (projectiles.size >= MAX_PROJECTILES) {
      return;
    }
    const projectileBonus = getCharacterProjectileBonus(player);
    const projectileSpeed =
      Math.max(1, base.projectileSpeed + effects.projectileSpeed) * (1 + projectileBonus / 100);
    const damage = Math.max(1, base.damage + effects.damage);
    const pierce = Math.max(0, base.pierce + effects.pierce);
    const extra = effects.extraProjectiles;
    const range = base.range + effects.range;
    const baseAngle = Math.atan2(aim.y, aim.x);
    const spreadStep = 0.12;

    const spawnOne = (angle: number, returning: boolean): void => {
      if (projectiles.size >= MAX_PROJECTILES) {
        return;
      }
      const id = `p_${projectileSeq++}`;
      // 回旋刃：生命周期由"飞出→返回→回到玩家"控制，不按射程耗尽（M3）
      const isBoomerang = behavior.type === "boomerang";
      projectiles.set(id, {
        id,
        ownerId: player.sessionId,
        ownerType: "player",
        weaponId: weapon.id,
        position: { ...player.position },
        prevPosition: { ...player.position },
        velocity: { x: Math.cos(angle) * projectileSpeed, y: Math.sin(angle) * projectileSpeed },
        damage,
        rangeLeft: isBoomerang ? 99_999 : range,
        pierceLeft: pierce,
        radius: base.projectileRadius,
        returning,
      });
    };

    spawnOne(baseAngle, false);
    for (let i = 1; i <= extra; i++) {
      const sign = i % 2 === 1 ? 1 : -1;
      const offset = sign * spreadStep * Math.ceil(i / 2);
      spawnOne(baseAngle + offset, false);
    }
    player.attackCooldownMs = cooldownMs;
    events.push({ kind: "shot", actorId: player.sessionId, position: { ...player.position }, aim });
  };

  /** 玩家主动技能（M3：守卫护盾 / 游侠冲刺）。 */
  const triggerActiveSkill = (sessionId: string): boolean => {
    const player = players.get(sessionId);
    if (!player) {
      return false;
    }
    if (player.activeCooldownMs > 0 || player.downed) {
      return false;
    }
    const active = getActiveSkill(player.characterId);
    if (!active) {
      return false;
    }
    player.activeCooldownMs = active.cooldownMs;
    if (active.kind === "shield") {
      player.shieldRemaining = active.shieldAbsorb ?? 0;
      player.shieldRemainingMs = active.shieldDurationMs ?? 0;
    } else if (active.kind === "dash") {
      const input = player.currentInput;
      const aim = input ? normalizeMovement(input.aimX, input.aimY) : { x: 0, y: 0 };
      if (aim.x === 0 && aim.y === 0) {
        player.activeCooldownMs = 0; // 无瞄准方向时退还冷却
        return false;
      }
      player.dashRemainingMs = active.dashDurationMs ?? 120;
      player.dashDir = { x: aim.x, y: aim.y };
    }
    return true;
  };

  /** M3 救援耗时（基础 + 倒地次数递增，受救援速度升级影响）。 */
  const getReviveDurationMs = (player: WorldPlayer, healer: WorldPlayer): number => {
    const base = rescue?.baseDurationMs ?? 3000;
    const perDown = rescue?.perDownIncrementMs ?? 1000;
    const max = rescue?.maxDurationMs ?? 6000;
    const duration = Math.min(base + perDown * Math.max(0, player.downCount - 1), max);
    const speedPercent = getUpgradeEffects(healer).reviveSpeedPercent;
    const characterSpeed = characters.get(healer.characterId)?.passive?.reviveSpeedPercent ?? 0;
    return Math.round(duration * (1 - (speedPercent + characterSpeed) / 100));
  };

  /** 玩家开始救援倒地队友（M3）。 */
  const startRevive = (healerId: string, targetId: string): boolean => {
    const healer = players.get(healerId);
    const target = players.get(targetId);
    if (!healer || !target || healerId === targetId) {
      return false;
    }
    if (!target.downed || target.revivingBy) {
      return false;
    }
    if (healer.downed) {
      return false;
    }
    const distance = Math.hypot(
      healer.position.x - target.position.x,
      healer.position.y - target.position.y,
    );
    if (distance > 80) {
      return false;
    }
    target.revivingBy = healerId;
    target.reviveProgressMs = 0;
    return true;
  };

  /** 取消救援（M3）。 */
  const cancelRevive = (healerId: string, targetId: string): void => {
    const target = players.get(targetId);
    if (target && target.revivingBy === healerId) {
      target.revivingBy = null;
      target.reviveProgressMs = 0;
    }
  };

  /**
   * 单人自救（文档 3.5：单人模式允许每局一次自救，便于独立测试）。
   * 仅当房间只有 1 名玩家、该玩家倒地且未使用过自救时生效；
   * 救起后恢复 35% 生命并获 2 秒无敌（与队友救援规则一致，文档 3.8）。
   */
  const selfRevive = (sessionId: string): boolean => {
    if (players.size !== 1) {
      return false;
    }
    const player = players.get(sessionId);
    if (!player || !player.downed || player.selfReviveUsed) {
      return false;
    }
    const healPercent = rescue?.healPercent ?? 35;
    const invincible = rescue?.invincibleMs ?? 2000;
    player.hp = Math.max(1, Math.round((player.maxHp * healPercent) / 100));
    player.downed = false;
    player.invincibleMs = invincible;
    player.revivingBy = null;
    player.reviveProgressMs = 0;
    player.selfReviveUsed = true;
    player.revivesGiven += 1;
    return true;
  };

  /** 推进救援进度（step 中调用）：救援者必须保持近距离。 */
  const tickRevives = (events: CombatEvent[]): void => {
    for (const target of players.values()) {
      if (!target.downed || !target.revivingBy) {
        continue;
      }
      const healer = players.get(target.revivingBy);
      if (!healer || healer.downed) {
        target.revivingBy = null;
        target.reviveProgressMs = 0;
        continue;
      }
      const distance = Math.hypot(
        healer.position.x - target.position.x,
        healer.position.y - target.position.y,
      );
      if (distance > 100) {
        // 救援者离开范围，救援中断
        target.revivingBy = null;
        target.reviveProgressMs = 0;
        continue;
      }
      const duration = getReviveDurationMs(target, healer);
      target.reviveProgressMs += 50;
      if (target.reviveProgressMs >= duration) {
        // 救起：35% 生命 + 2s 无敌（文档 3.8）
        const healPercent = rescue?.healPercent ?? 35;
        const invincible = rescue?.invincibleMs ?? 2000;
        target.hp = Math.max(1, Math.round((target.maxHp * healPercent) / 100));
        target.downed = false;
        target.invincibleMs = invincible;
        target.revivingBy = null;
        target.reviveProgressMs = 0;
        healer.revivesGiven += 1;
        events.push({
          kind: "revive",
          targetId: target.sessionId,
          healerId: healer.sessionId,
          position: { ...target.position },
        });
      }
    }
  };

  /** 玩家攻击冷却/主动技能冷却/护盾/无敌/倒地回复 计时。 */
  const tickPlayerStatuses = (): void => {
    for (const player of players.values()) {
      if (player.attackCooldownMs > 0) {
        player.attackCooldownMs = Math.max(0, player.attackCooldownMs - 50);
      }
      if (player.activeCooldownMs > 0) {
        player.activeCooldownMs = Math.max(0, player.activeCooldownMs - 50);
      }
      if (player.shieldRemainingMs > 0) {
        player.shieldRemainingMs = Math.max(0, player.shieldRemainingMs - 50);
        if (player.shieldRemainingMs <= 0) {
          player.shieldRemaining = 0;
        }
      }
      if (player.dashRemainingMs > 0) {
        player.dashRemainingMs = Math.max(0, player.dashRemainingMs - 50);
        const move = (220 * 2.2 * 50) / 1000;
        const next = moveWithObstacles(
          player.position,
          player.dashDir.x * move,
          player.dashDir.y * move,
          PLAYER_RADIUS,
        );
        player.position = next;
      }
      if (player.invincibleMs > 0) {
        player.invincibleMs = Math.max(0, player.invincibleMs - 50);
      }
    }
  };

  /** Boss 行为（M3：三招式 + 阶段转换）。 */
  const runBossBehavior = (bossEnemy: WorldEnemy, events: CombatEvent[]): void => {
    if (!boss) {
      return;
    }
    const hpRatio = bossEnemy.hp / bossEnemy.maxHp;
    const phase = hpRatio < 0.5 ? 2 : 1;
    bossEnemy.aiTimerMs -= 50;
    // 施法预警（M3-03）：剩余冷却进入预警窗口时同步 casting 状态，
    // 客户端据此圈示 Boss 即将施法（≥500ms 可反应，文档 4.4）。
    bossEnemy.aiState =
      bossEnemy.aiTimerMs > 0 && bossEnemy.aiTimerMs <= BOSS_CAST_WINDUP_MS ? "casting" : "idle";
    // 按阶段选择可用的招式
    const available = boss.abilities.filter((a) => a.phase <= phase);
    // 简单循环：每帧倒计时，到 0 时执行一个随机可用招式并重置冷却
    if (bossEnemy.aiTimerMs <= 0) {
      const ability = available[Math.floor(rng() * available.length)]!;
      bossEnemy.aiTimerMs = ability.cooldownMs;
      bossEnemy.aiState = "idle";
      if (ability.kind === "sweep") {
        // 近战横扫：对玩家扇形范围伤害
        const target = findNearestPlayer(bossEnemy);
        if (target) {
          const d = Math.hypot(
            target.position.x - bossEnemy.position.x,
            target.position.y - bossEnemy.position.y,
          );
          if (d <= (ability.sweepRadius ?? 180)) {
            damagePlayer(target, ability.sweepDamage ?? 25, events, "boss_sweep");
          }
        }
      } else if (ability.kind === "bullet_ring") {
        // 弹幕环：向四周发射环形投射物
        const count = ability.ringCount ?? 16;
        const speed = ability.ringSpeed ?? 260;
        for (let i = 0; i < count; i++) {
          if (projectiles.size >= MAX_PROJECTILES) {
            break;
          }
          const angle = (2 * Math.PI * i) / count;
          const id = `p_${projectileSeq++}`;
          projectiles.set(id, {
            id,
            ownerId: bossEnemy.id,
            ownerType: "enemy",
            weaponId: bossEnemy.typeId,
            position: { ...bossEnemy.position },
            prevPosition: { ...bossEnemy.position },
            velocity: { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed },
            damage: ability.ringDamage ?? 12,
            rangeLeft: 1000,
            pierceLeft: 0,
            radius: 7,
            returning: false,
          });
        }
      } else if (ability.kind === "summon") {
        // 召唤：生成普通敌人（受上限约束）
        const summonEnemyId = ability.summonEnemyId ?? "enemy_chaser";
        const count = ability.summonCount ?? 3;
        for (let i = 0; i < count; i++) {
          spawnEnemyOfType(summonEnemyId, {
            position: {
              x: bossEnemy.position.x + (rng() - 0.5) * 80,
              y: bossEnemy.position.y + (rng() - 0.5) * 80,
            },
          });
        }
      }
    }
    // 缓慢接近最近玩家
    const target = findNearestPlayer(bossEnemy);
    if (target) {
      moveEnemy(
        bossEnemy,
        target.position.x - bossEnemy.position.x,
        target.position.y - bossEnemy.position.y,
      );
    }
  };

  /** 敌人受击时接触伤害与击杀处理（M3：含 Boss、精英）。 */
  const applyEnemyContactAndDeath = (enemy: WorldEnemy, events: CombatEvent[]): void => {
    if (enemy.hp <= 0) {
      const xp = enemy.xpValue;
      enemies.delete(enemy.id);
      contactCooldown.delete(enemy.id);
      // 击杀者归属通过 hit 事件在 damageEnemy 中记录；经验均分团队
      grantTeamXp(xp, "", events);
      events.push({
        kind: "kill",
        actorId: "",
        targetId: enemy.id,
        xp,
        position: { ...enemy.position },
      });
      return;
    }
    // 接触伤害（普通敌人，每 500ms 一次）
    const elapsed = (contactCooldown.get(enemy.id) ?? 0) + 50;
    contactCooldown.set(enemy.id, elapsed);
    if (elapsed < ENEMY_CONTACT_TICK_MS) {
      return;
    }
    for (const player of players.values()) {
      if (player.downed) {
        continue;
      }
      if (
        !circlesOverlap(enemy, {
          position: player.position,
          radius: player.radius ?? PLAYER_RADIUS,
        })
      ) {
        continue;
      }
      // 坦克重击周期：重击期间接触伤害 × 倍率
      const behavior = enemyTypes.get(enemy.typeId)?.behavior;
      let dmg = enemy.contactDamage;
      if (behavior?.type === "tank" && enemy.aiState === "heavy") {
        dmg *= behavior.heavyDamageMultiplier;
      }
      damagePlayer(player, dmg, events, "contact");
    }
    contactCooldown.set(enemy.id, 0);
  };

  const step = (): CombatEvent[] => {
    const events: CombatEvent[] = [];

    // 0. 升级超时自动选择（先于移动，避免超时玩家卡帧）
    resolveExpiredUpgrades(events);

    // 玩家状态计时（冷却/护盾/冲刺/无敌）
    tickPlayerStatuses();

    // 1. 玩家移动 + 开火（倒地玩家暂停；升级不暂停——升级期间仍可移动/攻击）
    for (const player of players.values()) {
      if (player.downed) {
        continue; // 仅暂停倒地玩家
      }
      const input = player.currentInput;
      if (input) {
        const dir = normalizeMovement(input.moveX, input.moveY);
        if (dir.x !== 0 || dir.y !== 0) {
          const speed = getPlayerMoveSpeed(player);
          const { dx, dy } = computeMoveDelta(input.moveX, input.moveY, speed, 50);
          const next = moveWithObstacles(player.position, dx, dy, player.radius ?? PLAYER_RADIUS);
          player.position = next;
        }
        tryFire(player, input, events);
      }
    }

    // 常驻副武器：位置以服务端 tick 为准，命中后不会像普通投射物一样消失。
    syncOrbitingBlades(events);

    // 2. 敌人 AI（按 tick 分摊决策：5-10 次/s，文档 12.1）
    for (const enemy of enemies.values()) {
      if (enemy.typeId === boss?.id) {
        runBossBehavior(enemy, events);
        continue;
      }
      // AI 决策分摊：每 3 tick 一次 ≈ 6.67 次/s；按敌人 id 数值错开相位，
      // 且前几个 tick 一定执行一次（避免测试/刚生成时不决策）。
      const thinkInterval = 3;
      const seqNum = Number.parseInt(enemy.id.replace(/\D/g, ""), 10) || 0;
      const shouldThink =
        (currentTick + seqNum) % thinkInterval === 0 || currentTick < thinkInterval;
      if (shouldThink) {
        runEnemyBehavior(enemy, events);
      }
      // 坦克重击状态机：接近玩家且冷却结束时触发重击
      const behavior = enemyTypes.get(enemy.typeId)?.behavior;
      if (behavior?.type === "tank") {
        enemy.aiTimerMs -= 50;
        if (enemy.aiTimerMs <= 0) {
          enemy.aiState = "heavy";
          enemy.aiTimerMs = 500;
        } else if (enemy.aiState === "heavy" && enemy.aiTimerMs <= 450) {
          enemy.aiState = "idle";
          enemy.aiTimerMs = behavior.heavyCooldownMs;
        }
      }
    }

    // 3. 敌人接触伤害 + 死亡清理
    for (const enemy of [...enemies.values()]) {
      applyEnemyContactAndDeath(enemy, events);
    }

    // 4. 投射物飞行与命中
    for (const projectile of [...projectiles.values()]) {
      if (projectile.weaponId === ORBITING_BLADE_WEAPON_ID) {
        continue;
      }
      const stepPx = (50 / 1000) * Math.hypot(projectile.velocity.x, projectile.velocity.y);
      projectile.rangeLeft -= stepPx;
      if (projectile.rangeLeft <= 0) {
        projectiles.delete(projectile.id);
        continue;
      }
      // 记录上一帧位置（扫掠碰撞，M3）
      projectile.prevPosition = { ...projectile.position };
      projectile.position = {
        x: projectile.position.x + (projectile.velocity.x * 50) / 1000,
        y: projectile.position.y + (projectile.velocity.y * 50) / 1000,
      };
      // 回旋刃：飞出最远距离后转向返回（M3）
      if (projectile.returning === false && projectile.weaponId === "weapon_boomerang") {
        const owner = players.get(projectile.ownerId);
        const behavior = weapons.get(projectile.weaponId)?.behavior;
        if (owner) {
          const distFromOwner = Math.hypot(
            projectile.position.x - owner.position.x,
            projectile.position.y - owner.position.y,
          );
          const maxDist = behavior?.type === "boomerang" ? behavior.maxDistance : 200;
          if (distFromOwner >= maxDist) {
            projectile.returning = true;
            const speed = Math.hypot(projectile.velocity.x, projectile.velocity.y);
            const dx = owner.position.x - projectile.position.x;
            const dy = owner.position.y - projectile.position.y;
            const len = Math.hypot(dx, dy) || 1;
            projectile.velocity = {
              x: (dx / len) * speed * 1.4,
              y: (dy / len) * speed * 1.4,
            };
          }
        }
      }
      // 回旋刃返回阶段：飞回玩家
      if (projectile.returning) {
        const owner = players.get(projectile.ownerId);
        if (owner) {
          const dx = owner.position.x - projectile.position.x;
          const dy = owner.position.y - projectile.position.y;
          const len = Math.hypot(dx, dy) || 1;
          const speed = Math.hypot(projectile.velocity.x, projectile.velocity.y);
          projectile.velocity = {
            x: (dx / len) * speed,
            y: (dy / len) * speed,
          };
          if (len < owner.radius + projectile.radius + 4) {
            projectiles.delete(projectile.id);
            continue;
          }
        }
      }

      // 命中判定（M3：扫掠检测，高速弹体不跳过目标）
      let consumed = false;
      if (projectile.ownerType === "player") {
        // 玩家投射物打敌人
        for (const enemy of enemies.values()) {
          if (
            enemy.hp <= 0 ||
            !segmentOverlapsCircle(
              projectile.prevPosition,
              projectile.position,
              enemy,
              projectile.radius,
            )
          ) {
            continue;
          }
          const ownerPlayer = players.get(projectile.ownerId);
          const res = damageEnemy(enemy, projectile.damage, ownerPlayer, projectile, events);
          void res;
          if (enemy.hp <= 0) {
            if (ownerPlayer) {
              finishPlayerKill(enemy, ownerPlayer, events);
            } else {
              enemies.delete(enemy.id);
              contactCooldown.delete(enemy.id);
            }
          }
          if (projectile.pierceLeft > 0) {
            projectile.pierceLeft -= 1;
          } else {
            consumed = true;
          }
          break;
        }
      } else {
        // 敌人投射物打玩家
        for (const player of players.values()) {
          if (player.downed) {
            continue;
          }
          const radius = player.radius ?? PLAYER_RADIUS;
          if (
            !segmentOverlapsCircle(
              projectile.prevPosition,
              projectile.position,
              { position: player.position, radius },
              projectile.radius,
            )
          ) {
            continue;
          }
          damagePlayer(player, projectile.damage, events, "enemy_projectile");
          consumed = true;
          break;
        }
      }
      if (consumed) {
        projectiles.delete(projectile.id);
      }
    }

    // 5. 救援进度
    tickRevives(events);

    // 6. Boss 出场逻辑（由房间层在局长阶段调用 spawnEnemyOfType(boss.id)）

    currentTick += 1;
    return events;
  };

  return {
    bounds,
    playerSpeed,
    mapObstacles: obstacles,
    players,
    enemies,
    projectiles,
    addPlayer,
    removePlayer,
    getPlayer,
    applyInput,
    clearInput,
    spawnEnemy,
    spawnEnemyOfType,
    resetCombatEntities,
    step,
    chooseUpgrade,
    triggerActiveSkill,
    startRevive,
    cancelRevive,
    selfRevive,
  };
}
