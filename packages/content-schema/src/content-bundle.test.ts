import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ContentBundleSchema,
  VALIDATED_CONTENT,
  type Affix,
  type BossConfig,
  type CharacterConfig,
  type EnemyConfig,
  type UpgradeConfig,
  type WeaponConfig,
} from "./index.js";

/**
 * 内容配置一致性校验（文档 9）：
 * - content/*.json 是配置源文件；
 * - src/content.ts 导出的常量必须与 JSON 文件逐字段一致；
 * - 整个内容包必须通过 ContentBundleSchema 校验。
 */
function readJson(relativePath: string): unknown {
  return JSON.parse(readFileSync(resolve(import.meta.dirname, relativePath), "utf8"));
}

/** 检查给定 JSON 与内容常量逐字段一致。 */
function expectJsonMatches(relativePath: string, value: unknown): void {
  expect(readJson(relativePath)).toEqual(value);
}

describe("内容配置源文件（content/*.json）", () => {
  it("角色 ranger.json 与 RANGER 常量一致", () => {
    expectJsonMatches("../../../content/characters/ranger.json", VALIDATED_CONTENT.characters[0]);
  });

  it("角色 guardian.json 与 GUARDIAN 常量一致（M3）", () => {
    const guardian = VALIDATED_CONTENT.characters.find((c) => c.id === "guardian")!;
    expect(guardian, "guardian 应存在").toBeDefined();
    expectJsonMatches(
      "../../../content/characters/guardian.json",
      guardian satisfies CharacterConfig,
    );
  });

  it("武器 crossbow.json 与 CROSSBOW 常量一致", () => {
    expectJsonMatches(
      "../../../content/weapons/crossbow.json",
      VALIDATED_CONTENT.weapons.find((w) => w.id === "weapon_crossbow")!,
    );
  });

  it("武器 boomerang.json 与 BOOMERANG 常量一致（M3 回旋刃）", () => {
    const weapon = VALIDATED_CONTENT.weapons.find((w) => w.id === "weapon_boomerang")!;
    expect(weapon, "weapon_boomerang 应存在").toBeDefined();
    expectJsonMatches("../../../content/weapons/boomerang.json", weapon satisfies WeaponConfig);
  });

  it("武器 arcane_pulse.json 与 ARCANE_PULSE 常量一致（M3 奥术脉冲）", () => {
    const weapon = VALIDATED_CONTENT.weapons.find((w) => w.id === "weapon_arcane_pulse")!;
    expect(weapon, "weapon_arcane_pulse 应存在").toBeDefined();
    expectJsonMatches("../../../content/weapons/arcane_pulse.json", weapon satisfies WeaponConfig);
  });

  it("副武器 orbiting_blade.json 与 ORBITING_BLADE 常量一致", () => {
    const weapon = VALIDATED_CONTENT.weapons.find((w) => w.id === "weapon_orbiting_blade")!;
    expect(weapon, "weapon_orbiting_blade 应存在").toBeDefined();
    expectJsonMatches(
      "../../../content/weapons/orbiting_blade.json",
      weapon satisfies WeaponConfig,
    );
  });

  it("5 种敌人 JSON 与常量一致（M3）", () => {
    const ids = ["enemy_chaser", "enemy_charger", "enemy_shooter", "enemy_tank", "enemy_support"];
    for (const id of ids) {
      const enemy = VALIDATED_CONTENT.enemies.find((e) => e.id === id)!;
      expect(enemy, `${id} 应存在`).toBeDefined();
      expectJsonMatches(
        `../../../content/enemies/${id.replace("enemy_", "")}.json`,
        enemy satisfies EnemyConfig,
      );
    }
  });

  it("4 个精英词缀 JSON 与常量一致（M3）", () => {
    const ids = ["affix_brute", "affix_swift", "affix_toxic", "affix_armored"];
    for (const id of ids) {
      const affix = VALIDATED_CONTENT.affixes.find((a) => a.id === id)!;
      expect(affix, `${id} 应存在`).toBeDefined();
      expectJsonMatches(
        `../../../content/affixes/${id.replace("affix_", "")}.json`,
        affix satisfies Affix,
      );
    }
  });

  it("Boss overlord.json 与 BOSS 常量一致（M3）", () => {
    const boss = VALIDATED_CONTENT.boss!;
    expect(boss, "boss 应存在").toBeDefined();
    expectJsonMatches("../../../content/boss/overlord.json", boss satisfies BossConfig);
  });

  it("升级项 JSON 与 UPGRADE 常量一致（含环刃技能链）", () => {
    const upgradeIds = [
      "up_damage",
      "up_fire_rate",
      "up_pierce",
      "up_projectile_speed",
      "up_extra_projectile",
      "up_max_hp",
      "up_move_speed",
      "up_kill_heal",
      "up_range",
      "up_knockback",
      "up_slow",
      "up_revive_speed",
      "up_revive_heal",
      "up_hit_shield",
      "up_crit_chance",
      "up_crit_multiplier",
      "up_pulse_radius",
      "up_pulse_cooldown",
      "up_boomerang_size",
      "up_team_heal_overflow",
      "up_orbit_blade",
      "up_orbit_blade_count",
      "up_orbit_blade_damage",
      "up_orbit_blade_reach",
      "up_orbit_blade_haste",
    ];
    expect(upgradeIds.length).toBe(25);
    for (const id of upgradeIds) {
      const upgrade = VALIDATED_CONTENT.upgrades.find((u) => u.id === id)!;
      expect(upgrade, `升级项 ${id} 应存在`).toBeDefined();
      expectJsonMatches(`../../../content/upgrades/${id}.json`, upgrade satisfies UpgradeConfig);
    }
  });

  it("升级池约束自洽：前置与互斥引用的升级项都存在，maxLevel≥1", () => {
    const byId = new Map(VALIDATED_CONTENT.upgrades.map((u) => [u.id, u]));
    for (const u of VALIDATED_CONTENT.upgrades) {
      expect(u.maxLevel, `${u.id} maxLevel`).toBeGreaterThanOrEqual(1);
      if (u.prereq) {
        const prereqUpgrade = byId.get(u.prereq.upgradeId);
        expect(prereqUpgrade, `${u.id} 前置 ${u.prereq.upgradeId} 存在`).toBeDefined();
        expect(u.prereq.level, `${u.id} 前置等级`).toBeLessThanOrEqual(
          prereqUpgrade?.maxLevel ?? 0,
        );
      }
      for (const ex of u.mutuallyExclusiveWith ?? []) {
        expect(byId.has(ex), `${u.id} 互斥引用 ${ex} 存在`).toBe(true);
      }
    }
  });

  it("至少 3 个明确联动（文档 3.8：穿透+减速、范围+击退、救起+团队护盾）", () => {
    const byId = new Map(VALIDATED_CONTENT.upgrades.map((u) => [u.id, u]));
    const slow = byId.get("up_slow");
    const knockback = byId.get("up_knockback");
    const hitShield = byId.get("up_hit_shield");
    // 联动①：穿透 + 命中减速（up_slow 前置 up_pierce）
    expect(slow?.prereq?.upgradeId).toBe("up_pierce");
    // 联动②：范围 + 击退（up_knockback 与 up_range 同 area 标签，效果可叠加）
    expect(knockback?.tags).toContain("area");
    expect(byId.get("up_range")?.tags).toContain("area");
    // 联动③：救起 + 团队护盾（up_hit_shield 前置 up_revive_heal）
    expect(hitShield?.prereq?.upgradeId).toBe("up_revive_heal");
  });

  it("内容包整体通过 ContentBundleSchema 校验", () => {
    expect(ContentBundleSchema.safeParse(VALIDATED_CONTENT).success).toBe(true);
  });

  it("内容规模达标：2 角色、4 武器、5 敌人、≥24 升级、1 Boss", () => {
    expect(VALIDATED_CONTENT.characters).toHaveLength(2);
    expect(VALIDATED_CONTENT.weapons).toHaveLength(4);
    expect(VALIDATED_CONTENT.enemies).toHaveLength(5);
    expect(VALIDATED_CONTENT.upgrades.length).toBeGreaterThanOrEqual(24);
    expect(VALIDATED_CONTENT.affixes.length).toBeGreaterThanOrEqual(2);
    expect(VALIDATED_CONTENT.boss).toBeDefined();
  });

  it("局长配置：时长 18 分钟、敌人上限 150、投射物 300（M3 约束）", () => {
    const run = VALIDATED_CONTENT.run;
    expect(run.durationMs).toBe(18 * 60_000);
    expect(run.maxEnemies).toBe(150);
    expect(run.maxProjectiles).toBe(300);
    expect(run.waves.length).toBeGreaterThanOrEqual(4);
    expect(run.waves.some((w) => w.allowBoss)).toBe(true);
  });

  it("难度缩放与救援配置齐全（文档 3.6/3.8）", () => {
    const d = VALIDATED_CONTENT.difficulty;
    expect(d.enemyHpPerExtraPlayer).toBe(0.55);
    expect(d.enemySpawnPerExtraPlayer).toBe(0.35);
    expect(d.bossHpPerExtraPlayer).toBe(0.75);
    expect(d.xpRequirementPerExtraPlayer).toBe(0.18);
    const r = VALIDATED_CONTENT.rescue;
    expect(r.baseDurationMs).toBe(3000);
    expect(r.maxDurationMs).toBe(6000);
    expect(r.healPercent).toBe(35);
    expect(r.invincibleMs).toBe(2000);
  });

  it("每个内容项 id 唯一（文档 9：id 永不复用）", () => {
    const ids = [
      ...VALIDATED_CONTENT.characters.map((c) => c.id),
      ...VALIDATED_CONTENT.weapons.map((w) => w.id),
      ...VALIDATED_CONTENT.enemies.map((e) => e.id),
      ...VALIDATED_CONTENT.upgrades.map((u) => u.id),
      ...VALIDATED_CONTENT.affixes.map((a) => a.id),
    ];
    expect(new Set(ids).size).toBe(ids.length);
  });
});
