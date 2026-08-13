/**
 * @roguelink/content-schema — 内容配置 Zod Schema 定义。
 *
 * 原则（开发文档 9 节）：
 * - 数值不散落在业务条件分支，统一由本文件 Schema 约束并校验；
 * - 所有内容对象必须通过 Schema 校验后方可进入游戏模拟；
 * - `id` 永不复用，`contentVersion` 变化代表玩法内容变更。
 */

import { z } from "zod";

// ---------- 基础数值 Schema ----------

/** 有限正数（伤害、速度、半径、生命等）。 */
const positiveFinite = z.number().positive().finite();
/** 非负有限数（接触伤害等）。 */
const nonNegativeFinite = z.number().nonnegative().finite();
/** 正整数（冷却毫秒等）。 */
const positiveInt = z.number().int().positive();
/** 非负整数（穿透次数、经验值等）。 */
const nonNegativeInt = z.number().int().min(0);

// ---------- 角色 ----------

/** 角色基础属性（开发文档 3.4 初始值）。 */
export const CharacterBaseSchema = z
  .object({
    /** 最大生命。 */
    maxHp: positiveFinite,
    /** 移动速度 px/s。 */
    moveSpeed: positiveFinite,
    /** 碰撞半径 px。 */
    radius: positiveFinite,
    /** 暴击率（百分比，如 5 = 5%）。 */
    critChancePercent: nonNegativeFinite.default(5),
    /** 暴击倍率（百分比，如 150 = 150% 伤害）。 */
    critMultiplierPercent: positiveFinite.default(150),
    /** 拾取半径 px。 */
    pickupRadius: positiveFinite.default(72),
  })
  .strict();

/** 角色被动技能（M3：守卫/游侠，文档 3.8）。 */
export const CharacterPassiveSchema = z
  .object({
    /** 最大生命百分比加成（如 20 = +20%）。 */
    maxHpPercent: nonNegativeFinite.optional(),
    /** 救援速度百分比加成（如 30 = +30%）。 */
    reviveSpeedPercent: nonNegativeFinite.optional(),
    /** 移动速度百分比加成（如 8 = +8%）。 */
    moveSpeedPercent: nonNegativeFinite.optional(),
    /** 投射物速度百分比加成（如 15 = +15%）。 */
    projectileSpeedPercent: nonNegativeFinite.optional(),
  })
  .strict();

/** 角色主动技能（M3：守卫护盾 / 游侠冲刺，文档 3.8）。 */
export const CharacterActiveSchema = z
  .object({
    /** 技能类型：护盾（吸收伤害）/ 冲刺（沿瞄准方向）。 */
    kind: z.enum(["shield", "dash"]),
    /** 冷却毫秒。 */
    cooldownMs: positiveInt,
    /** 护盾持续时间毫秒（kind=shield）。 */
    shieldDurationMs: positiveInt.optional(),
    /** 护盾吸收总量（kind=shield）。 */
    shieldAbsorb: positiveFinite.optional(),
    /** 冲刺距离 px（kind=dash）。 */
    dashDistance: positiveFinite.optional(),
    /** 冲刺持续时间毫秒（kind=dash）。 */
    dashDurationMs: positiveInt.optional(),
  })
  .strict();

/** 角色配置。M2-01 只启用基础数值，被动/主动技能由 M3 启用。 */
export const CharacterConfigSchema = z
  .object({
    id: z.string().min(1).max(32),
    contentVersion: positiveInt,
    displayNameKey: z.string().min(1),
    base: CharacterBaseSchema,
    /** 被动技能（M3）。 */
    passive: CharacterPassiveSchema.optional(),
    /** 主动技能（M3）。 */
    active: CharacterActiveSchema.optional(),
    assetKeys: z
      .object({
        sprite: z.string().min(1),
      })
      .strict(),
  })
  .strict();

// ---------- 武器 ----------

/**
 * 武器行为（M3：连发弩直线 / 回旋刃折返 / 奥术脉冲光环）。
 * M2-01 连发弩是唯一直线投射物，M3 起由 behavior 决定发射与命中规则。
 */
export const WeaponBehaviorSchema = z.discriminatedUnion("type", [
  // 直线投射物（默认，M2-01 连发弩）
  z.object({ type: z.literal("projectile") }).strict(),
  // 回旋刃：飞出后返回，可二次命中（文档 3.8）
  z
    .object({
      type: z.literal("boomerang"),
      /** 返回速度倍率（相对发射速度）。 */
      returnSpeedMultiplier: positiveFinite,
      /** 最远飞出距离 px（到达后返回）。 */
      maxDistance: positiveFinite,
    })
    .strict(),
  // 奥术脉冲：角色周围周期范围伤害（文档 3.8）
  z
    .object({
      type: z.literal("aura"),
      /** 脉冲半径 px。 */
      radius: positiveFinite,
      /** 脉冲间隔毫秒。 */
      intervalMs: positiveInt,
    })
    .strict(),
  // 环绕飞刃：作为常驻副武器绕角色旋转，服务端按刀刃位置判定命中
  z
    .object({
      type: z.literal("orbit"),
      /** 基础轨道半径 px。 */
      orbitRadius: positiveFinite,
      /** 基础角速度 rad/s。 */
      angularSpeed: positiveFinite,
      /** 同一把飞刃再次命中同一敌人的最短间隔毫秒。 */
      hitIntervalMs: positiveInt,
    })
    .strict(),
]);

/** 武器基础数值。 */
export const WeaponBaseSchema = z
  .object({
    /** 单发伤害。 */
    damage: positiveFinite,
    /** 攻击冷却（毫秒），按住攻击按钮时按此频率发射。 */
    cooldownMs: positiveInt,
    /** 投射物速度 px/s（projectile/boomerang 使用；aura 可为 0）。 */
    projectileSpeed: nonNegativeFinite,
    /** 最大射程 px（投射物存活距离）。 */
    range: positiveFinite,
    /** 穿透次数（0 表示命中一个目标即消失）。 */
    pierce: nonNegativeInt,
    /** 投射物碰撞半径 px（aura 可为 0）。 */
    projectileRadius: nonNegativeFinite,
  })
  .strict();

/** 武器配置。 */
export const WeaponConfigSchema = z
  .object({
    id: z.string().min(1).max(32),
    contentVersion: positiveInt,
    displayNameKey: z.string().min(1),
    base: WeaponBaseSchema,
    /** 行为模式（M3：直线/回旋刃/光环）。 */
    behavior: WeaponBehaviorSchema.default({ type: "projectile" }),
    assetKeys: z
      .object({
        icon: z.string().min(1),
        projectile: z.string().min(1),
        sound: z.string().min(1),
      })
      .strict(),
  })
  .strict()
  .superRefine((weapon, ctx) => {
    // 直线/回旋刃需要投射物速度与半径；环刃只需要碰撞半径；光环均不需要
    if (weapon.behavior.type === "projectile" || weapon.behavior.type === "boomerang") {
      if (weapon.base.projectileSpeed <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["base", "projectileSpeed"],
          message: `${weapon.id}（${weapon.behavior.type}）需要 projectileSpeed > 0`,
        });
      }
      if (weapon.base.projectileRadius <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["base", "projectileRadius"],
          message: `${weapon.id}（${weapon.behavior.type}）需要 projectileRadius > 0`,
        });
      }
    }
    if (weapon.behavior.type === "orbit" && weapon.base.projectileRadius <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["base", "projectileRadius"],
        message: `${weapon.id}（orbit）需要 projectileRadius > 0`,
      });
    }
  });

// ---------- 敌人 ----------

/** 敌人基础数值。 */
export const EnemyBaseSchema = z
  .object({
    /** 最大生命。 */
    maxHp: positiveFinite,
    /** 移动速度 px/s。 */
    moveSpeed: positiveFinite,
    /** 碰撞半径 px。 */
    radius: positiveFinite,
    /** 接触伤害（碰到玩家按间隔扣除）。 */
    contactDamage: nonNegativeFinite,
    /** 击杀经验值。 */
    xpValue: nonNegativeInt,
    /** 多人难度生命倍率基数（文档 3.6）。 */
    hpScalePerExtraPlayer: nonNegativeFinite,
  })
  .strict();

/** 敌人行为（M3：文档 3.8 五种敌人）。 */
export const EnemyBehaviorSchema = z.discriminatedUnion("type", [
  // 追逐者：直接接近最近玩家
  z.object({ type: z.literal("chaser") }).strict(),
  // 冲锋者：预警后直线冲锋
  z
    .object({
      type: z.literal("charger"),
      /** 预警时长毫秒。 */
      windupMs: positiveInt,
      /** 冲锋速度 px/s。 */
      chargeSpeed: positiveFinite,
      /** 冲锋距离 px。 */
      chargeDistance: positiveFinite,
      /** 冲锋冷却毫秒（两次冲锋间隔）。 */
      cooldownMs: positiveInt,
    })
    .strict(),
  // 投射者：保持距离并发射慢速弹
  z
    .object({
      type: z.literal("shooter"),
      /** 期望保持距离 px（太近会后退）。 */
      preferredRange: positiveFinite,
      /** 开火冷却毫秒。 */
      fireCooldownMs: positiveInt,
      /** 投射物伤害。 */
      projectileDamage: positiveFinite,
      /** 投射物速度 px/s。 */
      projectileSpeed: positiveFinite,
      /** 投射物半径 px。 */
      projectileRadius: positiveFinite,
    })
    .strict(),
  // 坦克：低速高血，近距离重击
  z
    .object({
      type: z.literal("tank"),
      /** 重击冷却毫秒（重击时伤害更高）。 */
      heavyCooldownMs: positiveInt,
      /** 重击伤害倍率（相对 contactDamage）。 */
      heavyDamageMultiplier: positiveFinite,
    })
    .strict(),
  // 辅助者：为附近敌人加速或治疗
  z
    .object({
      type: z.literal("support"),
      /** 光环半径 px（影响范围内敌人）。 */
      auraRadius: positiveFinite,
      /** 治疗冷却毫秒。 */
      healCooldownMs: positiveInt,
      /** 每次治疗量。 */
      healAmount: positiveFinite,
      /** 加速百分比（如 20 = +20%）。 */
      hastePercent: nonNegativeFinite,
    })
    .strict(),
]);

/** 敌人配置。 */
export const EnemyConfigSchema = z
  .object({
    id: z.string().min(1).max(32),
    contentVersion: positiveInt,
    displayNameKey: z.string().min(1),
    base: EnemyBaseSchema,
    /** 行为模式（M3）。 */
    behavior: EnemyBehaviorSchema,
    assetKeys: z
      .object({
        sprite: z.string().min(1),
      })
      .strict(),
  })
  .strict();

// ---------- 精英词缀（M3） ----------

/**
 * 精英词缀：敌人附带 1-2 个词缀（文档 3.8"组合两种词缀"）。
 * 数值为效果系数。
 */
export const AffixSchema = z
  .object({
    id: z.string().min(1).max(32),
    contentVersion: positiveInt,
    displayNameKey: z.string().min(1),
    /** 生命倍率加成（如 2 = 精英 2 倍血）。 */
    hpMultiplier: positiveFinite,
    /** 移速倍率（如 1.3 = +30%）。 */
    speedMultiplier: positiveFinite,
    /** 伤害倍率（如 1.5）。 */
    damageMultiplier: positiveFinite,
    /** 击杀经验倍率（如 2）。 */
    xpMultiplier: positiveFinite,
    /** 词缀类型（用于客户端表现区分）。 */
    kind: z.enum(["brute", "swift", "toxic", "armored"]),
  })
  .strict();

// ---------- Boss（M3） ----------

/** Boss 招式（文档 3.8：近战横扫、弹幕环、召唤）。 */
export const BossAbilitySchema = z
  .object({
    id: z.string().min(1).max(32),
    kind: z.enum(["sweep", "bullet_ring", "summon"]),
    /** 冷却毫秒（该招式两次使用间隔）。 */
    cooldownMs: positiveInt,
    /** 近战横扫：扇形半径 px。 */
    sweepRadius: positiveFinite.optional(),
    /** 近战横扫：扇形伤害。 */
    sweepDamage: positiveFinite.optional(),
    /** 弹幕环：弹丸数量。 */
    ringCount: positiveInt.optional(),
    /** 弹幕环：弹丸速度 px/s。 */
    ringSpeed: positiveFinite.optional(),
    /** 弹幕环：单发伤害。 */
    ringDamage: positiveFinite.optional(),
    /** 召唤：生成敌人数量。 */
    summonCount: positiveInt.optional(),
    /** 召唤：生成的敌人类型 id（引用普通敌人）。 */
    summonEnemyId: z.string().min(1).max(32).optional(),
    /** 触发阶段（1/2，按剩余血量比例）。 */
    phase: positiveInt,
  })
  .strict();

/** Boss 配置。 */
export const BossConfigSchema = z
  .object({
    id: z.string().min(1).max(32),
    contentVersion: positiveInt,
    displayNameKey: z.string().min(1),
    base: EnemyBaseSchema,
    /** 招式列表。 */
    abilities: z.array(BossAbilitySchema).min(1),
    assetKeys: z
      .object({
        sprite: z.string().min(1),
      })
      .strict(),
  })
  .strict();

// ---------- 内容包 ----------

// ---------- 升级项 ----------

/**
 * 升级效果（M2-02）：对玩家/武器属性的结构化数值修改。
 * 全部可选；未出现的字段不受影响。数值为"每级"增量。
 * M3 扩展：范围/击退/减速/救援/护盾/暴击（联动升级，文档 3.8）。
 */
export const UpgradeEffectSchema = z
  .object({
    /** 最大生命增量（升级时同步补满等量当前生命）。 */
    maxHp: positiveFinite.optional(),
    /** 移动速度增量 px/s。 */
    moveSpeed: positiveFinite.optional(),
    /** 武器伤害增量。 */
    damage: positiveFinite.optional(),
    /** 攻击冷却增量（毫秒；负值表示射速提升）。 */
    cooldownMs: z.number().finite().optional(),
    /** 投射物速度增量 px/s。 */
    projectileSpeed: positiveFinite.optional(),
    /** 穿透次数增量。 */
    pierce: nonNegativeInt.optional(),
    /** 额外投射物数量（1 = 每次发射多一发，扇形偏移）。 */
    extraProjectiles: nonNegativeInt.optional(),
    /** 击杀回复生命（合作能力，击杀任意敌人时恢复）。 */
    killHeal: positiveFinite.optional(),
    /** 范围半径增量（光环/回旋刃）。 */
    range: positiveFinite.optional(),
    /** 击退距离增量 px（命中时推开敌人）。 */
    knockback: nonNegativeFinite.optional(),
    /** 命中减速百分比（如 30 = 减速 30%，持续 slowDurationMs）。 */
    slowPercent: nonNegativeFinite.optional(),
    /** 命中减速持续时间毫秒。 */
    slowDurationMs: positiveInt.optional(),
    /** 救援速度百分比加成。 */
    reviveSpeedPercent: nonNegativeFinite.optional(),
    /** 救起生命百分比加成（如 10 = 救起 45% 生命）。 */
    reviveHealPercent: nonNegativeFinite.optional(),
    /** 受击护盾（吸收固定伤害，cd 内一次）。 */
    hitShieldAbsorb: positiveFinite.optional(),
    /** 暴击率百分比增量。 */
    critChancePercent: nonNegativeFinite.optional(),
    /** 暴击倍率百分比增量（如 20 = +20% 暴击伤害）。 */
    critMultiplierPercent: nonNegativeFinite.optional(),
    /** 环绕飞刃数量增量；首次获得即解锁技能。 */
    orbitBladeCount: positiveInt.optional(),
    /** 每把环绕飞刃的伤害增量。 */
    orbitBladeDamage: positiveFinite.optional(),
    /** 环绕轨道半径增量 px。 */
    orbitBladeRadius: positiveFinite.optional(),
    /** 飞刃碰撞半径增量 px。 */
    orbitBladeSize: positiveFinite.optional(),
    /** 环绕角速度增量 rad/s。 */
    orbitBladeSpeed: positiveFinite.optional(),
    /** 命中间隔增量 ms；负值表示攻击频率提升。 */
    orbitBladeHitCooldownMs: z.number().finite().optional(),
  })
  .strict();

/** 升级项配置（文档 3.7/3.8：maxLevel、前置、互斥、权重、标签）。 */
export const UpgradeConfigSchema = z
  .object({
    id: z.string().min(1).max(32),
    contentVersion: positiveInt,
    displayNameKey: z.string().min(1),
    descriptionKey: z.string().min(1),
    /** 可升级的最大等级。 */
    maxLevel: positiveInt,
    /** 前置：需先达到指定升级项的指定等级。 */
    prereq: z
      .object({ upgradeId: z.string().min(1).max(32), level: positiveInt })
      .strict()
      .optional(),
    /** 互斥：与这些升级项不能同时拥有。 */
    mutuallyExclusiveWith: z.array(z.string().min(1).max(32)).optional(),
    /** 标签：武器强化 / 通用属性 / 合作能力等，用于构筑展示与定向生成。 */
    tags: z.array(z.string().min(1).max(32)).default([]),
    /** 生成权重：越高越容易被选中（文档 3.7 随机满足约束）。 */
    weight: z.number().positive().finite(),
    effect: UpgradeEffectSchema,
  })
  .strict();

// ---------- 内容包 ----------

/** 多人难度缩放公式（文档 3.6：四公式入配置）。 */
export const DifficultyScaleSchema = z
  .object({
    /** 敌人生命倍率 = 1 + hp × (n-1)。 */
    enemyHpPerExtraPlayer: nonNegativeFinite,
    /** 敌人生成倍率 = 1 + spawn × (n-1)。 */
    enemySpawnPerExtraPlayer: nonNegativeFinite,
    /** Boss 生命倍率 = 1 + bossHp × (n-1)。 */
    bossHpPerExtraPlayer: nonNegativeFinite,
    /** 经验需求倍率 = 1 + xp × (n-1)。 */
    xpRequirementPerExtraPlayer: nonNegativeFinite,
  })
  .strict();

/** 倒地救援参数（M3，文档 3.8：初始 3s，每次+1s 至 6s，救起 35% 生命+2s 无敌）。 */
export const RescueConfigSchema = z
  .object({
    /** 首次救援耗时毫秒。 */
    baseDurationMs: positiveInt,
    /** 每次倒地后救援耗时增量毫秒。 */
    perDownIncrementMs: positiveInt,
    /** 救援耗时上限毫秒。 */
    maxDurationMs: positiveInt,
    /** 救起生命百分比（如 35 = 35% 最大生命）。 */
    healPercent: nonNegativeFinite,
    /** 救起后无敌毫秒。 */
    invincibleMs: positiveInt,
  })
  .strict();

/** 局长（单局）配置（M3：18 分钟节奏，文档 3.2 配置化）。 */
export const RunConfigSchema = z
  .object({
    /** 局长时长毫秒。 */
    durationMs: positiveInt,
    /** 波次阶段列表（按时间推进）。 */
    waves: z
      .array(
        z
          .object({
            /** 阶段起始时间毫秒（0 起）。 */
            startAtMs: nonNegativeInt,
            /** 敌人数量上限（单类基础值，乘以生成倍率）。 */
            enemyCap: positiveInt,
            /** 生成间隔 tick（50ms/tick）。 */
            spawnIntervalTicks: positiveInt,
            /** 该阶段可出现的敌人类型 id 列表。 */
            enemyTypes: z.array(z.string().min(1).max(32)),
            /** 是否允许精英。 */
            allowElite: z.boolean().default(false),
            /** 是否允许 Boss。 */
            allowBoss: z.boolean().default(false),
          })
          .strict(),
      )
      .min(1),
    /** 敌人硬上限（任务卡：150）。 */
    maxEnemies: positiveInt,
    /** 投射物硬上限（任务卡：300）。 */
    maxProjectiles: positiveInt,
    /** 掉落硬上限（任务卡：50，MVP 暂未实现掉落物，保留字段）。 */
    maxPickups: positiveInt,
  })
  .strict();

/** 内容包：M2 阶段全部配置。 */
export const ContentBundleSchema = z
  .object({
    contentVersion: positiveInt,
    characters: z.array(CharacterConfigSchema),
    weapons: z.array(WeaponConfigSchema),
    enemies: z.array(EnemyConfigSchema),
    upgrades: z.array(UpgradeConfigSchema),
    /** 精英词缀（M3）。 */
    affixes: z.array(AffixSchema).default([]),
    /** Boss（M3）。 */
    boss: BossConfigSchema.optional(),
    /** 多人难度缩放（M3，文档 3.6）。 */
    difficulty: DifficultyScaleSchema.default({
      enemyHpPerExtraPlayer: 0.55,
      enemySpawnPerExtraPlayer: 0.35,
      bossHpPerExtraPlayer: 0.75,
      xpRequirementPerExtraPlayer: 0.18,
    }),
    /** 倒地救援（M3）。 */
    rescue: RescueConfigSchema.default({
      baseDurationMs: 3000,
      perDownIncrementMs: 1000,
      maxDurationMs: 6000,
      healPercent: 35,
      invincibleMs: 2000,
    }),
    /** 局长（M3，18 分钟）。 */
    run: RunConfigSchema,
  })
  .strict();

// ---------- 推断类型 ----------

export type CharacterBase = z.infer<typeof CharacterBaseSchema>;
export type CharacterPassive = z.infer<typeof CharacterPassiveSchema>;
export type CharacterActive = z.infer<typeof CharacterActiveSchema>;
export type CharacterConfig = z.infer<typeof CharacterConfigSchema>;
export type WeaponBase = z.infer<typeof WeaponBaseSchema>;
export type WeaponBehavior = z.infer<typeof WeaponBehaviorSchema>;
export type WeaponConfig = z.infer<typeof WeaponConfigSchema>;
export type EnemyBase = z.infer<typeof EnemyBaseSchema>;
export type EnemyBehavior = z.infer<typeof EnemyBehaviorSchema>;
export type EnemyConfig = z.infer<typeof EnemyConfigSchema>;
export type Affix = z.infer<typeof AffixSchema>;
export type BossAbility = z.infer<typeof BossAbilitySchema>;
export type BossConfig = z.infer<typeof BossConfigSchema>;
export type UpgradeEffect = z.infer<typeof UpgradeEffectSchema>;
export type UpgradeConfig = z.infer<typeof UpgradeConfigSchema>;
export type DifficultyScale = z.infer<typeof DifficultyScaleSchema>;
export type RescueConfig = z.infer<typeof RescueConfigSchema>;
export type RunConfig = z.infer<typeof RunConfigSchema>;
export type ContentBundle = z.infer<typeof ContentBundleSchema>;
