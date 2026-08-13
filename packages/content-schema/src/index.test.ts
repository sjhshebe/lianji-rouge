import { describe, expect, it } from "vitest";
import {
  CONTENT_VERSION,
  DEFAULT_CONTENT,
  VALIDATED_CONTENT,
  getAffix,
  getBoss,
  getCharacter,
  getEnemy,
  getUpgrade,
  getWeapon,
} from "./index.js";

describe("@roguelink/content-schema M2/M3", () => {
  it("导出默认内容包：2 角色、4 武器、5 敌人、≥24 升级、词缀与 Boss", () => {
    expect(DEFAULT_CONTENT.characters).toHaveLength(2);
    expect(DEFAULT_CONTENT.weapons).toHaveLength(4);
    expect(DEFAULT_CONTENT.enemies).toHaveLength(5);
    expect(DEFAULT_CONTENT.upgrades.length).toBeGreaterThanOrEqual(24);
    expect(DEFAULT_CONTENT.affixes.length).toBeGreaterThanOrEqual(2);
    expect(DEFAULT_CONTENT.boss).toBeDefined();
  });

  it("内容常量通过 Schema 校验（VALIDATED_CONTENT 可被读取）", () => {
    expect(VALIDATED_CONTENT.contentVersion).toBeGreaterThanOrEqual(3);
    expect(VALIDATED_CONTENT.contentVersion).toBe(CONTENT_VERSION);
    expect(getCharacter("ranger")?.base.maxHp).toBeGreaterThan(0);
    expect(getCharacter("guardian")?.active?.kind).toBe("shield");
    expect(getWeapon("weapon_crossbow")?.base.damage).toBeGreaterThan(0);
    expect(getEnemy("enemy_chaser")?.base.xpValue).toBeGreaterThan(0);
  });

  it("角色技能与武器行为可查询（M3）", () => {
    expect(getCharacter("ranger")?.passive?.moveSpeedPercent).toBe(8);
    expect(getCharacter("guardian")?.passive?.maxHpPercent).toBe(20);
    expect(getWeapon("weapon_boomerang")?.behavior.type).toBe("boomerang");
    expect(getWeapon("weapon_arcane_pulse")?.behavior.type).toBe("aura");
    expect(getWeapon("weapon_orbiting_blade")?.behavior.type).toBe("orbit");
    expect(getEnemy("enemy_charger")?.behavior.type).toBe("charger");
    expect(getEnemy("enemy_support")?.behavior.type).toBe("support");
  });

  it("升级项可查询，且覆盖武器/通用/合作三类标签（M2-02/M3）", () => {
    const upDamage = getUpgrade("up_damage");
    expect(upDamage?.effect.damage).toBe(3);
    const upExtra = getUpgrade("up_extra_projectile");
    expect(upExtra?.prereq?.upgradeId).toBe("up_fire_rate");
    expect(upExtra?.mutuallyExclusiveWith).toContain("up_pierce");
    const tags = new Set(VALIDATED_CONTENT.upgrades.flatMap((u) => u.tags));
    expect(tags.has("weapon")).toBe(true);
    expect(tags.has("general")).toBe(true);
    expect(tags.has("coop")).toBe(true);
    expect(tags.has("area")).toBe(true); // 联动② 范围+击退
    expect(tags.has("orbit")).toBe(true);
  });

  it("词缀与 Boss 可查询（M3）", () => {
    expect(getAffix("affix_brute")?.hpMultiplier).toBe(2);
    const boss = getBoss();
    expect(boss?.abilities.some((a) => a.kind === "sweep")).toBe(true);
    expect(boss?.abilities.some((a) => a.kind === "bullet_ring")).toBe(true);
    expect(boss?.abilities.some((a) => a.kind === "summon")).toBe(true);
  });

  it("查询不存在的 id 返回 undefined", () => {
    expect(getCharacter("ghost")).toBeUndefined();
    expect(getWeapon("ghost")).toBeUndefined();
    expect(getEnemy("ghost")).toBeUndefined();
    expect(getUpgrade("ghost")).toBeUndefined();
    expect(getAffix("ghost")).toBeUndefined();
  });
});
