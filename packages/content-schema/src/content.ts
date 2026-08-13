/**
 * 默认内容包（M2-01）。
 *
 * 内容来源：`content/*.json`（配置源文件，含注释无法在 JSON 中，故数值以 JSON 为准）。
 * 本文件把配置载入为经 ContentBundleSchema 校验的 TypeScript 常量，供服务端/客户端使用；
 * `content/*.json` 与本常量的一致性由 `content-bundle.test.ts` 在 CI 中校验（文档 9）。
 */

import {
  ContentBundleSchema,
  type Affix,
  type BossConfig,
  type CharacterConfig,
  type ContentBundle,
  type EnemyConfig,
  type UpgradeConfig,
  type WeaponConfig,
} from "./schemas.js";
import { CONTENT_VERSION } from "./content-version.js";

/** 游侠（M2-01 首个角色；M3 启用被动与主动技能，文档 3.8：输出/机动）。 */
export const RANGER: CharacterConfig = {
  id: "ranger",
  contentVersion: 2,
  displayNameKey: "character.ranger.name",
  base: {
    maxHp: 100,
    moveSpeed: 220,
    radius: 16,
    critChancePercent: 5,
    critMultiplierPercent: 150,
    pickupRadius: 72,
  },
  passive: { moveSpeedPercent: 8, projectileSpeedPercent: 15 },
  active: { kind: "dash", cooldownMs: 4000, dashDistance: 160, dashDurationMs: 120 },
  assetKeys: { sprite: "sprite_player_ranger" },
};

/** 守卫（M3 第二个角色，文档 3.8：生存/救援）。 */
export const GUARDIAN: CharacterConfig = {
  id: "guardian",
  contentVersion: 1,
  displayNameKey: "character.guardian.name",
  base: {
    maxHp: 120,
    moveSpeed: 200,
    radius: 18,
    critChancePercent: 5,
    critMultiplierPercent: 150,
    pickupRadius: 72,
  },
  passive: { maxHpPercent: 20, reviveSpeedPercent: 30 },
  active: { kind: "shield", cooldownMs: 12000, shieldDurationMs: 2500, shieldAbsorb: 60 },
  assetKeys: { sprite: "sprite_player_guardian" },
};

/** 连发弩（M2-01 首个武器，文档 3.8/9 节示例数值）。 */
export const CROSSBOW: WeaponConfig = {
  id: "weapon_crossbow",
  contentVersion: 2,
  displayNameKey: "weapon.crossbow.name",
  base: {
    damage: 12,
    cooldownMs: 350,
    projectileSpeed: 620,
    range: 720,
    pierce: 0,
    projectileRadius: 6,
  },
  behavior: { type: "projectile" },
  assetKeys: {
    icon: "icon_weapon_crossbow",
    projectile: "projectile_bolt",
    sound: "sfx_crossbow_fire",
  },
};

/** 回旋刃（M3，文档 3.8：飞出后返回，可二次命中）。 */
export const BOOMERANG: WeaponConfig = {
  id: "weapon_boomerang",
  contentVersion: 1,
  displayNameKey: "weapon.boomerang.name",
  base: {
    damage: 18,
    cooldownMs: 700,
    projectileSpeed: 480,
    range: 420,
    pierce: 0,
    projectileRadius: 10,
  },
  behavior: { type: "boomerang", returnSpeedMultiplier: 1.4, maxDistance: 420 },
  assetKeys: {
    icon: "icon_weapon_boomerang",
    projectile: "projectile_boomerang",
    sound: "sfx_boomerang_throw",
  },
};

/** 奥术脉冲（M3，文档 3.8：角色周围周期范围伤害）。 */
export const ARCANE_PULSE: WeaponConfig = {
  id: "weapon_arcane_pulse",
  contentVersion: 1,
  displayNameKey: "weapon.arcane_pulse.name",
  base: {
    damage: 10,
    cooldownMs: 600,
    projectileSpeed: 0,
    range: 160,
    pierce: 0,
    projectileRadius: 0,
  },
  behavior: { type: "aura", radius: 160, intervalMs: 900 },
  assetKeys: {
    icon: "icon_weapon_arcane_pulse",
    projectile: "projectile_pulse",
    sound: "sfx_pulse_ring",
  },
};

/** 环绕飞刃（常驻副武器）：由升级解锁，不替换角色当前主武器。 */
export const ORBITING_BLADE: WeaponConfig = {
  id: "weapon_orbiting_blade",
  contentVersion: 1,
  displayNameKey: "weapon.orbiting_blade.name",
  base: {
    damage: 9,
    cooldownMs: 450,
    projectileSpeed: 0,
    range: 76,
    pierce: 0,
    projectileRadius: 13,
  },
  behavior: {
    type: "orbit",
    orbitRadius: 76,
    angularSpeed: 2.6,
    hitIntervalMs: 450,
  },
  assetKeys: {
    icon: "projectile_orbiting_blade",
    projectile: "projectile_orbiting_blade",
    sound: "sfx_orbiting_blade_hit",
  },
};

/** 追逐者（M2-01 首个敌人，文档 3.8：直接接近最近玩家）。 */
export const CHASER: EnemyConfig = {
  id: "enemy_chaser",
  contentVersion: 2,
  displayNameKey: "enemy.chaser.name",
  base: {
    maxHp: 30,
    moveSpeed: 110,
    radius: 14,
    contactDamage: 8,
    xpValue: 5,
    hpScalePerExtraPlayer: 0.55,
  },
  behavior: { type: "chaser" },
  assetKeys: { sprite: "sprite_enemy_chaser" },
};

/** 冲锋者（M3，文档 3.8：预警后直线冲锋，训练躲避）。 */
export const CHARGER: EnemyConfig = {
  id: "enemy_charger",
  contentVersion: 1,
  displayNameKey: "enemy.charger.name",
  base: {
    maxHp: 45,
    moveSpeed: 90,
    radius: 15,
    contactDamage: 14,
    xpValue: 8,
    hpScalePerExtraPlayer: 0.55,
  },
  behavior: {
    type: "charger",
    windupMs: 800,
    chargeSpeed: 420,
    chargeDistance: 360,
    cooldownMs: 2600,
  },
  assetKeys: { sprite: "sprite_enemy_charger" },
};

/** 投射者（M3，文档 3.8：保持距离并发射慢速弹，迫使改变站位）。 */
export const SHOOTER: EnemyConfig = {
  id: "enemy_shooter",
  contentVersion: 1,
  displayNameKey: "enemy.shooter.name",
  base: {
    maxHp: 25,
    moveSpeed: 75,
    radius: 13,
    contactDamage: 6,
    xpValue: 7,
    hpScalePerExtraPlayer: 0.55,
  },
  behavior: {
    type: "shooter",
    preferredRange: 320,
    fireCooldownMs: 2200,
    projectileDamage: 8,
    projectileSpeed: 220,
    projectileRadius: 6,
  },
  assetKeys: { sprite: "sprite_enemy_shooter" },
};

/** 坦克（M3，文档 3.8：低速高血，近距离重击）。 */
export const TANK: EnemyConfig = {
  id: "enemy_tank",
  contentVersion: 1,
  displayNameKey: "enemy.tank.name",
  base: {
    maxHp: 140,
    moveSpeed: 55,
    radius: 22,
    contactDamage: 12,
    xpValue: 14,
    hpScalePerExtraPlayer: 0.55,
  },
  behavior: { type: "tank", heavyCooldownMs: 3000, heavyDamageMultiplier: 2 },
  assetKeys: { sprite: "sprite_enemy_tank" },
};

/** 辅助者（M3，文档 3.8：为附近敌人加速或治疗，提供集火目标）。 */
export const SUPPORT: EnemyConfig = {
  id: "enemy_support",
  contentVersion: 1,
  displayNameKey: "enemy.support.name",
  base: {
    maxHp: 40,
    moveSpeed: 85,
    radius: 14,
    contactDamage: 5,
    xpValue: 9,
    hpScalePerExtraPlayer: 0.55,
  },
  behavior: {
    type: "support",
    auraRadius: 200,
    healCooldownMs: 3000,
    healAmount: 12,
    hastePercent: 20,
  },
  assetKeys: { sprite: "sprite_enemy_support" },
};

// ---------- 精英词缀（M3） ----------

export const AFFIX_BRUTE: Affix = {
  id: "affix_brute",
  contentVersion: 1,
  displayNameKey: "affix.brute.name",
  hpMultiplier: 2,
  speedMultiplier: 1,
  damageMultiplier: 1.5,
  xpMultiplier: 2,
  kind: "brute",
};

export const AFFIX_SWIFT: Affix = {
  id: "affix_swift",
  contentVersion: 1,
  displayNameKey: "affix.swift.name",
  hpMultiplier: 1.2,
  speedMultiplier: 1.5,
  damageMultiplier: 1,
  xpMultiplier: 1.5,
  kind: "swift",
};

export const AFFIX_TOXIC: Affix = {
  id: "affix_toxic",
  contentVersion: 1,
  displayNameKey: "affix.toxic.name",
  hpMultiplier: 1.3,
  speedMultiplier: 1,
  damageMultiplier: 1.5,
  xpMultiplier: 1.5,
  kind: "toxic",
};

export const AFFIX_ARMORED: Affix = {
  id: "affix_armored",
  contentVersion: 1,
  displayNameKey: "affix.armored.name",
  hpMultiplier: 1.6,
  speedMultiplier: 0.9,
  damageMultiplier: 1.2,
  xpMultiplier: 2,
  kind: "armored",
};

// ---------- Boss（M3） ----------

/** 虚空霸主：近战横扫、弹幕环、召唤（文档 3.8 最终团队检验）。 */
export const BOSS: BossConfig = {
  id: "boss_overlord",
  contentVersion: 1,
  displayNameKey: "enemy.boss.name",
  base: {
    maxHp: 900,
    moveSpeed: 45,
    radius: 42,
    contactDamage: 20,
    xpValue: 0,
    hpScalePerExtraPlayer: 0.55,
  },
  abilities: [
    {
      id: "boss_sweep",
      kind: "sweep",
      cooldownMs: 5000,
      sweepRadius: 180,
      sweepDamage: 25,
      phase: 1,
    },
    {
      id: "boss_ring",
      kind: "bullet_ring",
      cooldownMs: 4000,
      ringCount: 16,
      ringSpeed: 260,
      ringDamage: 12,
      phase: 1,
    },
    {
      id: "boss_summon",
      kind: "summon",
      cooldownMs: 9000,
      summonCount: 3,
      summonEnemyId: "enemy_chaser",
      phase: 2,
    },
  ],
  assetKeys: { sprite: "sprite_enemy_boss" },
};

/** M2-02 升级池：连发弩武器强化 + 通用属性 + 合作能力（文档 3.8）。 */
export const UPGRADE_DAMAGE: UpgradeConfig = {
  id: "up_damage",
  contentVersion: 1,
  displayNameKey: "upgrade.damage.name",
  descriptionKey: "upgrade.damage.desc",
  maxLevel: 5,
  tags: ["weapon", "crossbow"],
  weight: 100,
  effect: { damage: 3 },
};

export const UPGRADE_FIRE_RATE: UpgradeConfig = {
  id: "up_fire_rate",
  contentVersion: 1,
  displayNameKey: "upgrade.fire_rate.name",
  descriptionKey: "upgrade.fire_rate.desc",
  maxLevel: 5,
  tags: ["weapon", "crossbow"],
  weight: 90,
  effect: { cooldownMs: -40 },
};

export const UPGRADE_PIERCE: UpgradeConfig = {
  id: "up_pierce",
  contentVersion: 1,
  displayNameKey: "upgrade.pierce.name",
  descriptionKey: "upgrade.pierce.desc",
  maxLevel: 3,
  tags: ["weapon", "crossbow"],
  weight: 60,
  effect: { pierce: 1 },
};

export const UPGRADE_PROJECTILE_SPEED: UpgradeConfig = {
  id: "up_projectile_speed",
  contentVersion: 1,
  displayNameKey: "upgrade.projectile_speed.name",
  descriptionKey: "upgrade.projectile_speed.desc",
  maxLevel: 3,
  tags: ["weapon", "crossbow"],
  weight: 60,
  effect: { projectileSpeed: 120 },
};

export const UPGRADE_EXTRA_PROJECTILE: UpgradeConfig = {
  id: "up_extra_projectile",
  contentVersion: 1,
  displayNameKey: "upgrade.extra_projectile.name",
  descriptionKey: "upgrade.extra_projectile.desc",
  maxLevel: 3,
  tags: ["weapon", "crossbow"],
  weight: 40,
  // 前置：需要 2 级伤害或 2 级射速；与穿透互斥（避免单发多次命中过于失衡）
  prereq: { upgradeId: "up_fire_rate", level: 2 },
  mutuallyExclusiveWith: ["up_pierce"],
  effect: { extraProjectiles: 1 },
};

export const UPGRADE_MAX_HP: UpgradeConfig = {
  id: "up_max_hp",
  contentVersion: 1,
  displayNameKey: "upgrade.max_hp.name",
  descriptionKey: "upgrade.max_hp.desc",
  maxLevel: 5,
  tags: ["general"],
  weight: 80,
  effect: { maxHp: 20 },
};

export const UPGRADE_MOVE_SPEED: UpgradeConfig = {
  id: "up_move_speed",
  contentVersion: 1,
  displayNameKey: "upgrade.move_speed.name",
  descriptionKey: "upgrade.move_speed.desc",
  maxLevel: 3,
  tags: ["general"],
  weight: 60,
  effect: { moveSpeed: 18 },
};

export const UPGRADE_KILL_HEAL: UpgradeConfig = {
  id: "up_kill_heal",
  contentVersion: 1,
  displayNameKey: "upgrade.kill_heal.name",
  descriptionKey: "upgrade.kill_heal.desc",
  maxLevel: 3,
  tags: ["coop"],
  weight: 50,
  effect: { killHeal: 2 },
};

// ---------- M3 升级池扩展（文档 3.8：约 20 项 + 至少 3 个明确联动） ----------

export const UPGRADE_RANGE: UpgradeConfig = {
  id: "up_range",
  contentVersion: 1,
  displayNameKey: "upgrade.range.name",
  descriptionKey: "upgrade.range.desc",
  maxLevel: 4,
  tags: ["weapon", "area"],
  weight: 55,
  effect: { range: 20 },
};

export const UPGRADE_KNOCKBACK: UpgradeConfig = {
  id: "up_knockback",
  contentVersion: 1,
  displayNameKey: "upgrade.knockback.name",
  descriptionKey: "upgrade.knockback.desc",
  maxLevel: 3,
  tags: ["weapon", "area"],
  weight: 45,
  // 联动②：范围 + 击退（文档 3.8 明确联动之一）
  effect: { knockback: 30 },
};

export const UPGRADE_SLOW: UpgradeConfig = {
  id: "up_slow",
  contentVersion: 1,
  displayNameKey: "upgrade.slow.name",
  descriptionKey: "upgrade.slow.desc",
  maxLevel: 3,
  tags: ["weapon", "crossbow"],
  weight: 40,
  // 联动①：穿透 + 命中减速（文档 3.8 明确联动之一）
  prereq: { upgradeId: "up_pierce", level: 1 },
  effect: { slowPercent: 30, slowDurationMs: 1500 },
};

export const UPGRADE_REVIVE_SPEED: UpgradeConfig = {
  id: "up_revive_speed",
  contentVersion: 1,
  displayNameKey: "upgrade.revive_speed.name",
  descriptionKey: "upgrade.revive_speed.desc",
  maxLevel: 3,
  tags: ["coop"],
  weight: 50,
  effect: { reviveSpeedPercent: 25 },
};

export const UPGRADE_REVIVE_HEAL: UpgradeConfig = {
  id: "up_revive_heal",
  contentVersion: 1,
  displayNameKey: "upgrade.revive_heal.name",
  descriptionKey: "upgrade.revive_heal.desc",
  maxLevel: 3,
  tags: ["coop"],
  weight: 45,
  effect: { reviveHealPercent: 10 },
};

export const UPGRADE_HIT_SHIELD: UpgradeConfig = {
  id: "up_hit_shield",
  contentVersion: 1,
  displayNameKey: "upgrade.hit_shield.name",
  descriptionKey: "upgrade.hit_shield.desc",
  maxLevel: 3,
  tags: ["general"],
  weight: 45,
  // 联动③：救起 + 团队护盾（文档 3.8 明确联动之一）
  prereq: { upgradeId: "up_revive_heal", level: 1 },
  effect: { hitShieldAbsorb: 15 },
};

export const UPGRADE_CRIT_CHANCE: UpgradeConfig = {
  id: "up_crit_chance",
  contentVersion: 1,
  displayNameKey: "upgrade.crit_chance.name",
  descriptionKey: "upgrade.crit_chance.desc",
  maxLevel: 5,
  tags: ["general"],
  weight: 55,
  effect: { critChancePercent: 4 },
};

export const UPGRADE_CRIT_MULTIPLIER: UpgradeConfig = {
  id: "up_crit_multiplier",
  contentVersion: 1,
  displayNameKey: "upgrade.crit_multiplier.name",
  descriptionKey: "upgrade.crit_multiplier.desc",
  maxLevel: 3,
  tags: ["general"],
  weight: 40,
  prereq: { upgradeId: "up_crit_chance", level: 2 },
  effect: { critMultiplierPercent: 20 },
};

export const UPGRADE_PULSE_RADIUS: UpgradeConfig = {
  id: "up_pulse_radius",
  contentVersion: 1,
  displayNameKey: "upgrade.pulse_radius.name",
  descriptionKey: "upgrade.pulse_radius.desc",
  maxLevel: 4,
  tags: ["weapon", "arcane"],
  weight: 45,
  effect: { range: 25 },
};

export const UPGRADE_PULSE_COOLDOWN: UpgradeConfig = {
  id: "up_pulse_cooldown",
  contentVersion: 1,
  displayNameKey: "upgrade.pulse_cooldown.name",
  descriptionKey: "upgrade.pulse_cooldown.desc",
  maxLevel: 4,
  tags: ["weapon", "arcane"],
  weight: 45,
  effect: { cooldownMs: -100 },
};

export const UPGRADE_BOOMERANG_SIZE: UpgradeConfig = {
  id: "up_boomerang_size",
  contentVersion: 1,
  displayNameKey: "upgrade.boomerang_size.name",
  descriptionKey: "upgrade.boomerang_size.desc",
  maxLevel: 3,
  tags: ["weapon", "boomerang"],
  weight: 45,
  effect: { range: 30, damage: 2 },
};

export const UPGRADE_TEAM_HEAL_OVERFLOW: UpgradeConfig = {
  id: "up_team_heal_overflow",
  contentVersion: 1,
  displayNameKey: "upgrade.team_heal_overflow.name",
  descriptionKey: "upgrade.team_heal_overflow.desc",
  maxLevel: 3,
  tags: ["coop"],
  weight: 40,
  effect: { killHeal: 1 },
};

// ---------- 环绕飞刃技能链 ----------

export const UPGRADE_ORBIT_BLADE: UpgradeConfig = {
  id: "up_orbit_blade",
  contentVersion: 1,
  displayNameKey: "upgrade.orbit_blade.name",
  descriptionKey: "upgrade.orbit_blade.desc",
  maxLevel: 1,
  tags: ["skill", "orbit", "unlock"],
  weight: 140,
  effect: { orbitBladeCount: 1 },
};

export const UPGRADE_ORBIT_BLADE_COUNT: UpgradeConfig = {
  id: "up_orbit_blade_count",
  contentVersion: 1,
  displayNameKey: "upgrade.orbit_blade_count.name",
  descriptionKey: "upgrade.orbit_blade_count.desc",
  maxLevel: 3,
  prereq: { upgradeId: "up_orbit_blade", level: 1 },
  tags: ["skill", "orbit"],
  weight: 70,
  effect: { orbitBladeCount: 1 },
};

export const UPGRADE_ORBIT_BLADE_DAMAGE: UpgradeConfig = {
  id: "up_orbit_blade_damage",
  contentVersion: 1,
  displayNameKey: "upgrade.orbit_blade_damage.name",
  descriptionKey: "upgrade.orbit_blade_damage.desc",
  maxLevel: 4,
  prereq: { upgradeId: "up_orbit_blade", level: 1 },
  tags: ["skill", "orbit"],
  weight: 75,
  effect: { orbitBladeDamage: 5 },
};

export const UPGRADE_ORBIT_BLADE_REACH: UpgradeConfig = {
  id: "up_orbit_blade_reach",
  contentVersion: 1,
  displayNameKey: "upgrade.orbit_blade_reach.name",
  descriptionKey: "upgrade.orbit_blade_reach.desc",
  maxLevel: 3,
  prereq: { upgradeId: "up_orbit_blade", level: 1 },
  tags: ["skill", "orbit", "area"],
  weight: 60,
  effect: { orbitBladeRadius: 14, orbitBladeSize: 2 },
};

export const UPGRADE_ORBIT_BLADE_HASTE: UpgradeConfig = {
  id: "up_orbit_blade_haste",
  contentVersion: 1,
  displayNameKey: "upgrade.orbit_blade_haste.name",
  descriptionKey: "upgrade.orbit_blade_haste.desc",
  maxLevel: 3,
  prereq: { upgradeId: "up_orbit_blade", level: 1 },
  tags: ["skill", "orbit"],
  weight: 60,
  effect: { orbitBladeSpeed: 0.6, orbitBladeHitCooldownMs: -50 },
};

/** 默认内容包：2 角色、4 武器、5 敌人、4 词缀、1 Boss、25 升级项、18 分钟局长。 */
export const DEFAULT_CONTENT: ContentBundle = {
  contentVersion: CONTENT_VERSION,
  characters: [RANGER, GUARDIAN],
  weapons: [CROSSBOW, BOOMERANG, ARCANE_PULSE, ORBITING_BLADE],
  enemies: [CHASER, CHARGER, SHOOTER, TANK, SUPPORT],
  upgrades: [
    UPGRADE_DAMAGE,
    UPGRADE_FIRE_RATE,
    UPGRADE_PIERCE,
    UPGRADE_PROJECTILE_SPEED,
    UPGRADE_EXTRA_PROJECTILE,
    UPGRADE_MAX_HP,
    UPGRADE_MOVE_SPEED,
    UPGRADE_KILL_HEAL,
    UPGRADE_RANGE,
    UPGRADE_KNOCKBACK,
    UPGRADE_SLOW,
    UPGRADE_REVIVE_SPEED,
    UPGRADE_REVIVE_HEAL,
    UPGRADE_HIT_SHIELD,
    UPGRADE_CRIT_CHANCE,
    UPGRADE_CRIT_MULTIPLIER,
    UPGRADE_PULSE_RADIUS,
    UPGRADE_PULSE_COOLDOWN,
    UPGRADE_BOOMERANG_SIZE,
    UPGRADE_TEAM_HEAL_OVERFLOW,
    UPGRADE_ORBIT_BLADE,
    UPGRADE_ORBIT_BLADE_COUNT,
    UPGRADE_ORBIT_BLADE_DAMAGE,
    UPGRADE_ORBIT_BLADE_REACH,
    UPGRADE_ORBIT_BLADE_HASTE,
  ],
  affixes: [AFFIX_BRUTE, AFFIX_SWIFT, AFFIX_TOXIC, AFFIX_ARMORED],
  boss: BOSS,
  difficulty: {
    enemyHpPerExtraPlayer: 0.55,
    enemySpawnPerExtraPlayer: 0.35,
    bossHpPerExtraPlayer: 0.75,
    xpRequirementPerExtraPlayer: 0.18,
  },
  rescue: {
    baseDurationMs: 3000,
    perDownIncrementMs: 1000,
    maxDurationMs: 6000,
    healPercent: 35,
    invincibleMs: 2000,
  },
  run: {
    durationMs: 18 * 60_000,
    waves: [
      {
        startAtMs: 0,
        enemyCap: 8,
        spawnIntervalTicks: 40,
        enemyTypes: ["enemy_chaser"],
        allowElite: false,
        allowBoss: false,
      },
      {
        startAtMs: 2 * 60_000,
        enemyCap: 14,
        spawnIntervalTicks: 28,
        enemyTypes: ["enemy_chaser", "enemy_shooter"],
        allowElite: false,
        allowBoss: false,
      },
      {
        startAtMs: 6 * 60_000,
        enemyCap: 20,
        spawnIntervalTicks: 22,
        enemyTypes: ["enemy_chaser", "enemy_shooter", "enemy_charger"],
        allowElite: true,
        allowBoss: false,
      },
      {
        startAtMs: 11 * 60_000,
        enemyCap: 26,
        spawnIntervalTicks: 18,
        enemyTypes: ["enemy_chaser", "enemy_shooter", "enemy_charger", "enemy_tank"],
        allowElite: true,
        allowBoss: false,
      },
      {
        startAtMs: 16 * 60_000,
        enemyCap: 20,
        spawnIntervalTicks: 20,
        enemyTypes: ["enemy_chaser", "enemy_support"],
        allowElite: true,
        allowBoss: true,
      },
    ],
    maxEnemies: 150,
    maxProjectiles: 300,
    maxPickups: 50,
  },
};

/** 构建时校验：内容常量必须满足 Schema（文档 9：服务端启动与 CI 校验）。 */
export const VALIDATED_CONTENT: ContentBundle = ContentBundleSchema.parse(DEFAULT_CONTENT);

export function getCharacter(id: string): CharacterConfig | undefined {
  return VALIDATED_CONTENT.characters.find((c) => c.id === id);
}

export function getWeapon(id: string): WeaponConfig | undefined {
  return VALIDATED_CONTENT.weapons.find((w) => w.id === id);
}

export function getEnemy(id: string): EnemyConfig | undefined {
  return VALIDATED_CONTENT.enemies.find((e) => e.id === id);
}

export function getUpgrade(id: string): UpgradeConfig | undefined {
  return VALIDATED_CONTENT.upgrades.find((u) => u.id === id);
}

export function getAffix(id: string): Affix | undefined {
  return VALIDATED_CONTENT.affixes.find((a) => a.id === id);
}

export function getBoss(): BossConfig | undefined {
  return VALIDATED_CONTENT.boss;
}
