import { describe, expect, it } from "vitest";
import { DEFAULT_PLAYER_SPEED } from "@roguelink/movement";
import {
  ARCANE_PULSE,
  BOOMERANG,
  CHARGER,
  CHASER,
  CROSSBOW,
  GUARDIAN,
  ORBITING_BLADE,
  RANGER,
  SHOOTER,
  SUPPORT,
  TANK,
  UPGRADE_DAMAGE,
  UPGRADE_EXTRA_PROJECTILE,
  UPGRADE_FIRE_RATE,
  UPGRADE_KILL_HEAL,
  UPGRADE_MAX_HP,
  UPGRADE_MOVE_SPEED,
  UPGRADE_ORBIT_BLADE,
  UPGRADE_ORBIT_BLADE_COUNT,
  UPGRADE_ORBIT_BLADE_DAMAGE,
  UPGRADE_ORBIT_BLADE_HASTE,
  UPGRADE_ORBIT_BLADE_REACH,
  UPGRADE_PIERCE,
  UPGRADE_PROJECTILE_SPEED,
} from "@roguelink/content-schema";
import {
  createWorldSimulation,
  orbitBladePosition,
  PLAYER_RADIUS,
  UPGRADE_CHOICE_TIMEOUT_MS,
  type WorldProjectile,
  type WorldSimulation,
} from "./world-simulation.ts";

function createWorld(
  opts: Partial<{
    maxPlayers: number;
    bounds: { x: number; y: number; width: number; height: number };
  }> = {},
): WorldSimulation {
  return createWorldSimulation({
    maxPlayers: opts.maxPlayers ?? 4,
    bounds: opts.bounds ?? { x: 0, y: 0, width: 1280, height: 720 },
  });
}

describe("WorldSimulation 玩家实体", () => {
  it("未指定边界时使用 3840×2160 大地图", () => {
    const world = createWorldSimulation();
    const player = world.addPlayer("s1");

    expect(world.bounds).toEqual({ x: 0, y: 0, width: 3840, height: 2160 });
    expect(player.position).toEqual({ x: 1920, y: 1080 });
  });

  it("新玩家出生在世界中心（文档 3.9 出生区可达）", () => {
    const world = createWorld();
    const p = world.addPlayer("s1");
    expect(p.position).toEqual({ x: 640, y: 360 });
    expect(world.players.size).toBe(1);
  });

  it("可指定出生位置", () => {
    const world = createWorld();
    const p = world.addPlayer("s1", { x: 100, y: 200 });
    expect(p.position).toEqual({ x: 100, y: 200 });
  });

  it("满员后拒绝加入（文档 2.1：2-4 人）", () => {
    const world = createWorld({ maxPlayers: 2 });
    world.addPlayer("s1");
    world.addPlayer("s2");
    expect(() => world.addPlayer("s3")).toThrowError("房间已满");
  });

  it("重复加入返回已有实体（幂等）", () => {
    const world = createWorld();
    const a = world.addPlayer("s1");
    const b = world.addPlayer("s1");
    expect(a).toBe(b);
    expect(world.players.size).toBe(1);
  });

  it("removePlayer 移除实体", () => {
    const world = createWorld();
    world.addPlayer("s1");
    expect(world.removePlayer("s1")).toBe(true);
    expect(world.removePlayer("s1")).toBe(false);
    expect(world.getPlayer("s1")).toBeUndefined();
  });
});

describe("WorldSimulation 输入应用与序号", () => {
  it("接受递增序号并记录 lastProcessedSeq", () => {
    const world = createWorld();
    world.addPlayer("s1");
    expect(
      world.applyInput("s1", { seq: 1, moveX: 1, moveY: 0, buttons: 0, aimX: 0, aimY: 0 }),
    ).toBe(true);
    expect(world.getPlayer("s1")!.lastProcessedSeq).toBe(1);
    expect(
      world.applyInput("s1", { seq: 2, moveX: 0, moveY: 1, buttons: 0, aimX: 0, aimY: 0 }),
    ).toBe(true);
    expect(world.getPlayer("s1")!.lastProcessedSeq).toBe(2);
  });

  it("丢弃迟到/重复/乱序帧（文档 7.3 序号单调递增）", () => {
    const world = createWorld();
    world.addPlayer("s1");
    world.applyInput("s1", { seq: 5, moveX: 1, moveY: 0, buttons: 0, aimX: 0, aimY: 0 });
    expect(
      world.applyInput("s1", { seq: 5, moveX: 0, moveY: 0, buttons: 0, aimX: 0, aimY: 0 }),
    ).toBe(false);
    expect(
      world.applyInput("s1", { seq: 4, moveX: 0, moveY: 0, buttons: 0, aimX: 0, aimY: 0 }),
    ).toBe(false);
    expect(world.getPlayer("s1")!.lastProcessedSeq).toBe(5);
  });

  it("拒绝 NaN/Infinity 输入（文档 6.2 防御性兜底）", () => {
    const world = createWorld();
    world.addPlayer("s1");
    expect(
      world.applyInput("s1", { seq: NaN, moveX: 1, moveY: 0, buttons: 0, aimX: 0, aimY: 0 }),
    ).toBe(false);
    expect(
      world.applyInput("s1", { seq: 1, moveX: Infinity, moveY: 0, buttons: 0, aimX: 0, aimY: 0 }),
    ).toBe(false);
    expect(
      world.applyInput("s1", { seq: 2, moveX: 0, moveY: NaN, buttons: 0, aimX: 0, aimY: 0 }),
    ).toBe(false);
    expect(world.getPlayer("s1")!.lastProcessedSeq).toBe(0);
  });

  it("未加入的玩家输入被拒绝", () => {
    const world = createWorld();
    expect(
      world.applyInput("ghost", { seq: 1, moveX: 1, moveY: 0, buttons: 0, aimX: 0, aimY: 0 }),
    ).toBe(false);
  });
});

describe("WorldSimulation 权威移动与碰撞", () => {
  it("step 后玩家沿输入方向移动", () => {
    const world = createWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    world.applyInput("s1", { seq: 1, moveX: 1, moveY: 0, buttons: 0, aimX: 0, aimY: 0 });
    world.step();
    const p = world.getPlayer("s1")!;
    expect(p.position.x).toBeGreaterThan(640);
    expect(p.position.y).toBe(360);
  });

  it("50ms 步长位移 = 速度 × 0.05", () => {
    const world = createWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    world.applyInput("s1", { seq: 1, moveX: 1, moveY: 0, buttons: 0, aimX: 0, aimY: 0 });
    world.step();
    const p = world.getPlayer("s1")!;
    expect(p.position.x - 640).toBeCloseTo((DEFAULT_PLAYER_SPEED * 50) / 1000, 10);
  });

  it("无输入时保持静止", () => {
    const world = createWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    world.step();
    expect(world.getPlayer("s1")!.position).toEqual({ x: 640, y: 360 });
  });

  it("斜向移动速度不放大（归一化，文档 6.2）", () => {
    const world = createWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    world.applyInput("s1", { seq: 1, moveX: 1, moveY: 1, buttons: 0, aimX: 0, aimY: 0 });
    world.step();
    const p = world.getPlayer("s1")!;
    const dist = Math.hypot(p.position.x - 640, p.position.y - 360);
    expect(dist).toBeCloseTo((DEFAULT_PLAYER_SPEED * 50) / 1000, 10);
  });

  it("玩家被钳制在世界边界内（文档 6.6 边界碰撞）", () => {
    const world = createWorld();
    world.addPlayer("s1", { x: 10, y: 10 });
    world.applyInput("s1", { seq: 1, moveX: -1, moveY: -1, buttons: 0, aimX: 0, aimY: 0 });
    for (let i = 0; i < 100; i++) {
      world.step();
    }
    const p = world.getPlayer("s1")!;
    expect(p.position.x).toBeGreaterThanOrEqual(PLAYER_RADIUS);
    expect(p.position.y).toBeGreaterThanOrEqual(PLAYER_RADIUS);
    expect(p.position.x).toBeLessThanOrEqual(1280 - PLAYER_RADIUS);
    expect(p.position.y).toBeLessThanOrEqual(720 - PLAYER_RADIUS);
  });

  it("超范围输入（>1）也被归一化，不造成瞬移（文档 6.2 拒绝越界）", () => {
    const world = createWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    world.applyInput("s1", { seq: 1, moveX: 100, moveY: 0, buttons: 0, aimX: 0, aimY: 0 });
    world.step();
    const p = world.getPlayer("s1")!;
    expect(p.position.x - 640).toBeCloseTo((DEFAULT_PLAYER_SPEED * 50) / 1000, 6);
  });

  it("松开移动键后（零向量）静止", () => {
    const world = createWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    world.applyInput("s1", { seq: 1, moveX: 1, moveY: 0, buttons: 0, aimX: 0, aimY: 0 });
    world.step();
    world.applyInput("s1", { seq: 2, moveX: 0, moveY: 0, buttons: 0, aimX: 0, aimY: 0 });
    world.step();
    const p = world.getPlayer("s1")!;
    expect(p.position.x).toBeCloseTo(640 + (DEFAULT_PLAYER_SPEED * 50) / 1000, 10);
  });

  it("非法世界边界抛错", () => {
    expect(() =>
      createWorldSimulation({ bounds: { x: 0, y: 0, width: 0, height: 100 } }),
    ).toThrowError();
    expect(() => createWorldSimulation({ maxPlayers: 0 })).toThrowError();
  });
});

describe("WorldSimulation 断线输入归零（M1-08）", () => {
  it("clearInput 清空输入但保留位置（文档 3.5：角色仍留在世界中）", () => {
    const world = createWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    world.applyInput("s1", { seq: 1, moveX: 1, moveY: 0, buttons: 0, aimX: 0, aimY: 0 });
    world.step();
    const before = world.getPlayer("s1")!.position;

    expect(world.clearInput("s1")).toBe(true);
    const p = world.getPlayer("s1")!;
    expect(p.currentInput).toBeNull();
    expect(p.position).toEqual(before);
    // 清空后 step 不再移动
    world.step();
    expect(p.position).toEqual(before);
  });

  it("clearInput 对不存在的玩家返回 false", () => {
    const world = createWorld();
    expect(world.clearInput("ghost")).toBe(false);
  });

  it("清空后仍可接受更高序号的新输入（重连后恢复操作）", () => {
    const world = createWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    world.applyInput("s1", { seq: 3, moveX: 1, moveY: 0, buttons: 0, aimX: 0, aimY: 0 });
    world.clearInput("s1");
    // 重连后客户端从更高序号继续
    expect(
      world.applyInput("s1", { seq: 4, moveX: 0, moveY: 1, buttons: 0, aimX: 0, aimY: 0 }),
    ).toBe(true);
    expect(world.getPlayer("s1")!.lastProcessedSeq).toBe(4);
  });
});

// ---------- M2-01 战斗系统 ----------

import {
  ENEMY_SPAWN_SAFE_DISTANCE,
  xpForNextLevel,
  MAX_ENEMIES,
  MAX_PROJECTILES,
} from "./world-simulation.ts";

/** 创建带内容配置的世界（M2-01 战斗测试）。 */
function createCombatWorld() {
  return createWorldSimulation({
    maxPlayers: 4,
    bounds: { x: 0, y: 0, width: 1280, height: 720 },
    content: {
      character: RANGER,
      weapon: CROSSBOW,
      enemy: CHASER,
      upgrades: [
        UPGRADE_DAMAGE,
        UPGRADE_FIRE_RATE,
        UPGRADE_PIERCE,
        UPGRADE_PROJECTILE_SPEED,
        UPGRADE_EXTRA_PROJECTILE,
        UPGRADE_MAX_HP,
        UPGRADE_MOVE_SPEED,
        UPGRADE_KILL_HEAL,
      ],
    },
  });
}

/** 攻击输入：按住主攻击按钮，瞄准 +x 方向。 */
const attackRight = (seq: number, buttons: number) => ({
  seq,
  moveX: 0,
  moveY: 0,
  aimX: 1,
  aimY: 0,
  buttons,
});

const ATTACK = 1 << 0;

describe("WorldSimulation 攻击与投射物（M2-01）", () => {
  it("按住攻击且有效瞄准时生成投射物", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    world.applyInput("s1", attackRight(1, ATTACK));
    const events = world.step();
    expect(world.projectiles.size).toBe(1);
    expect(events.some((e) => e.kind === "shot")).toBe(true);
    const p = [...world.projectiles.values()][0]!;
    // step 内发射后立即飞行 31px，位置应沿 +x 前移
    expect(p.position.x).toBeGreaterThan(640);
    expect(p.position.y).toBe(360);
    expect(p.velocity.x).toBeGreaterThan(0);
    expect(p.velocity.y).toBe(0);
  });

  it("未按攻击按钮不生成投射物", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    world.applyInput("s1", attackRight(1, 0));
    world.step();
    expect(world.projectiles.size).toBe(0);
  });

  it("瞄准向量为零（(0,0)）不发射", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    world.applyInput("s1", { seq: 1, moveX: 0, moveY: 0, aimX: 0, aimY: 0, buttons: ATTACK });
    world.step();
    expect(world.projectiles.size).toBe(0);
  });

  it("攻击冷却内不重复发射（350ms 冷却 ≈ 7 tick）", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    world.applyInput("s1", attackRight(1, ATTACK));
    world.step();
    expect(world.projectiles.size).toBe(1);
    for (let i = 0; i < 6; i++) {
      world.applyInput("s1", attackRight(2 + i, ATTACK));
      world.step();
    }
    expect(world.projectiles.size).toBe(1);
    // 第 8 个 tick（400ms）冷却结束，再次发射
    world.applyInput("s1", attackRight(100, ATTACK));
    world.step();
    expect(world.projectiles.size).toBe(2);
  });

  it("投射物命中敌人造成伤害", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    const enemy = world.spawnEnemy();
    expect(enemy).toBeDefined();
    // 敌人移到玩家前方 40px 处（投射物半径 6 + 敌人半径 14 = 20 碰撞距离，
    // 620px/s × 50ms = 31px/帧，一帧即可命中）
    enemy!.position = { x: 680, y: 360 };
    world.applyInput("s1", attackRight(1, ATTACK));
    const events = world.step();
    const hit = events.find((e) => e.kind === "hit");
    expect(hit).toBeDefined();
    expect(hit!.kind).toBe("hit");
    expect((hit as { damage: number }).damage).toBe(CROSSBOW.base.damage);
    expect(enemy!.hp).toBe(enemy!.maxHp - CROSSBOW.base.damage);
  });

  it("投射物命中即消失（pierce=0，停止攻击后不再发射）", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    const enemy = world.spawnEnemy()!;
    enemy.position = { x: 660, y: 360 };
    enemy.hp = 100;
    world.applyInput("s1", attackRight(1, ATTACK));
    world.step(); // 命中并消耗投射物
    expect(world.projectiles.size).toBe(0);
    // 松开攻击按钮后不再生成
    world.applyInput("s1", { seq: 2, moveX: 0, moveY: 0, aimX: 1, aimY: 0, buttons: 0 });
    for (let i = 0; i < 10; i++) {
      world.step();
    }
    expect(world.projectiles.size).toBe(0);
    expect(enemy.hp).toBe(100 - CROSSBOW.base.damage);
  });
});

describe("WorldSimulation 敌人与击杀经验（M2-01）", () => {
  it("击杀敌人后经验按存活玩家均分（文档 3.7）", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    world.addPlayer("s2", { x: 300, y: 300 });
    const enemy = world.spawnEnemy()!;
    enemy.position = { x: 660, y: 360 };
    // 把敌人生命调到 1 发即可击杀
    enemy.hp = 1;
    const xpBefore = world.getPlayer("s1")!.exp;
    world.applyInput("s1", attackRight(1, ATTACK));
    for (let i = 0; i < 10 && world.enemies.size > 0; i++) {
      world.step();
    }
    expect(world.enemies.size).toBe(0);
    const share = Math.floor(CHASER.base.xpValue / 2);
    expect(world.getPlayer("s1")!.exp - xpBefore).toBe(share);
    expect(world.getPlayer("s2")!.exp).toBe(share);
  });

  it("击杀事件携带 xp 且击杀者 kills+1", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    const enemy = world.spawnEnemy()!;
    enemy.position = { x: 660, y: 360 };
    enemy.hp = 1;
    world.applyInput("s1", attackRight(1, ATTACK));
    let killEvent = null;
    for (let i = 0; i < 10 && world.enemies.size > 0; i++) {
      const events = world.step();
      killEvent = events.find((e) => e.kind === "kill") ?? killEvent;
    }
    expect(killEvent).not.toBeNull();
    expect(world.getPlayer("s1")!.kills).toBe(1);
  });

  it("敌人接触玩家造成伤害（接触伤害间隔 500ms）", () => {
    const world = createCombatWorld();
    const player = world.addPlayer("s1", { x: 640, y: 360 });
    const before = player.hp;
    const enemy = world.spawnEnemy()!;
    enemy.position = { x: 640, y: 360 };
    enemy.contactDamage = 8;
    for (let i = 0; i < 10; i++) {
      world.step();
    }
    expect(player.hp).toBeLessThan(before);
    expect(player.hp).toBe(before - 8);
  });

  it("敌人追向最近玩家", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    const enemy = world.spawnEnemy()!;
    enemy.position = { x: 640, y: 100 };
    world.step();
    expect(enemy.position.y).toBeGreaterThan(100);
  });
});

describe("WorldSimulation 敌人生成与上限（M2-01）", () => {
  it("spawnEnemy 在安全距离外生成", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    let spawned = 0;
    for (let i = 0; i < 100 && spawned < 1; i++) {
      if (world.spawnEnemy()) {
        spawned += 1;
      }
    }
    expect(spawned).toBe(1);
    const enemy = [...world.enemies.values()][0]!;
    const dist = Math.hypot(enemy.position.x - 640, enemy.position.y - 360);
    expect(dist).toBeGreaterThanOrEqual(ENEMY_SPAWN_SAFE_DISTANCE - 1);
  });

  it("大地图敌人在存活玩家视口边缘附近生成", () => {
    const world = createWorldSimulation({
      content: { character: RANGER, weapon: CROSSBOW, enemy: CHASER },
    });
    const player = world.addPlayer("s1");
    const enemy = world.spawnEnemy();

    expect(enemy).toBeDefined();
    const distance = Math.hypot(
      enemy!.position.x - player.position.x,
      enemy!.position.y - player.position.y,
    );
    expect(distance).toBeGreaterThanOrEqual(ENEMY_SPAWN_SAFE_DISTANCE);
    expect(distance).toBeLessThanOrEqual(800);
  });

  it("达到敌人上限后不再生成", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    // 直接填充到上限（指定出生位置绕过安全距离检查）
    for (let i = 0; i < MAX_ENEMIES; i++) {
      world.spawnEnemyOfType("enemy_chaser", {
        position: { x: 100 + (i % 20) * 10, y: 50 + (i % 5) * 20 },
      });
    }
    expect(world.enemies.size).toBeLessThanOrEqual(MAX_ENEMIES);
    const before = world.enemies.size;
    world.spawnEnemy();
    expect(world.enemies.size).toBe(before);
  });

  it("未提供内容配置时 spawnEnemy 返回 undefined（防御性）", () => {
    const world = createWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    expect(world.spawnEnemy()).toBeUndefined();
  });
});

describe("经验公式（文档 3.7）", () => {
  it("下一等级经验 = round(10 + 5*level + 1.5*level²)", () => {
    expect(xpForNextLevel(1)).toBe(17); // 10+5+1.5=16.5 → 17
    expect(xpForNextLevel(2)).toBe(26); // 10+10+6=26
    expect(xpForNextLevel(3)).toBe(39); // 10+15+13.5=38.5 → 39
  });

  it("等级为 0 或负数按 0 处理", () => {
    expect(xpForNextLevel(0)).toBe(10);
    expect(xpForNextLevel(-5)).toBe(10);
    expect(xpForNextLevel(NaN)).toBe(10);
  });
});

// ---------- M2-02 升级系统 ----------

describe("WorldSimulation 升级三选一（M2-02）", () => {
  /** 手动把经验补到阈值并击杀一个敌人，触发该玩家的待选升级（chaser xp=5）。 */
  function forceOffer(world: WorldSimulation, sessionId: string): void {
    const p = world.getPlayer(sessionId)!;
    // 补足当前升级所需经验
    p.exp += p.xpToNext;
    // 击杀一个低血量敌人触发 grantTeamXp（内含 while 升级循环 → offer）
    const enemy = world.spawnEnemy()!;
    enemy.position = { x: p.position.x + 30, y: p.position.y };
    enemy.hp = 1;
    world.applyInput(sessionId, {
      seq: p.lastProcessedSeq + 1,
      moveX: 0,
      moveY: 0,
      aimX: 1,
      aimY: 0,
      buttons: ATTACK,
    });
    for (let i = 0; i < 20 && world.enemies.size > 0; i++) {
      world.step();
    }
    expect(p.pendingUpgrade).not.toBeNull();
  }

  it("升级后生成 3 个合法选项（含约束过滤）", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    const p = world.getPlayer("s1")!;
    forceOffer(world, "s1");
    expect(p.pendingUpgrade).not.toBeNull();
    expect(p.pendingUpgrade!.options.length).toBe(3);
    // 选项互不重复
    expect(new Set(p.pendingUpgrade!.options).size).toBe(3);
    // 选项都是合法升级项
    const valid = [
      "up_damage",
      "up_fire_rate",
      "up_pierce",
      "up_projectile_speed",
      "up_extra_projectile",
      "up_max_hp",
      "up_move_speed",
      "up_kill_heal",
    ];
    for (const id of p.pendingUpgrade!.options) {
      expect(valid).toContain(id);
    }
    // 推荐项存在
    expect(p.pendingUpgrade!.recommend).toBeTruthy();
  });

  it("前置未满足时不会出现额外投射物；选择后清除待选", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    const p = world.getPlayer("s1")!;
    forceOffer(world, "s1");
    // 首级升级：up_extra_projectile 前置是 up_fire_rate 2 级，此刻不可能出现
    const options = p.pendingUpgrade!.options;
    expect(options).not.toContain("up_extra_projectile");
    // 选择任意一个选项
    const chosen = options[0]!;
    expect(world.chooseUpgrade("s1", chosen)).toBe(true);
    expect(p.upgrades.get(chosen)).toBe(1);
    expect(p.pendingUpgrade).toBeNull();
  });

  it("已满级或与互斥项冲突的升级不会出现", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    const p = world.getPlayer("s1")!;
    // 直接把 up_fire_rate 升到满级（maxLevel=5）模拟已拥有
    p.upgrades = new Map(p.upgrades).set("up_fire_rate", 5);
    forceOffer(world, "s1");
    expect(p.pendingUpgrade).not.toBeNull();
    expect(p.pendingUpgrade!.options).not.toContain("up_fire_rate");
    // 已拥有 up_pierce 时，互斥项 up_extra_projectile 不出现
    p.upgrades = new Map(p.upgrades).set("up_pierce", 1);
    p.pendingUpgrade = null;
    forceOffer(world, "s1");
    expect(p.pendingUpgrade).not.toBeNull();
    expect(p.pendingUpgrade!.options).not.toContain("up_extra_projectile");
  });

  it("选择合法选项应用效果并清空待选；非法选项被拒", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    const p = world.getPlayer("s1")!;
    forceOffer(world, "s1");
    const chosen = p.pendingUpgrade!.options[0]!;
    expect(world.chooseUpgrade("s1", chosen)).toBe(true);
    expect(p.pendingUpgrade).toBeNull();
    // 没有待选时选择被拒
    expect(world.chooseUpgrade("s1", "up_damage")).toBe(false);
  });

  it("升级等待期间不暂停该玩家移动与攻击（M3-02 调整：升级不停顿）", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    world.addPlayer("s2", { x: 300, y: 300 });
    const p1 = world.getPlayer("s1")!;
    const p2 = world.getPlayer("s2")!;
    // s1 触发待选升级
    forceOffer(world, "s1");
    expect(p1.pendingUpgrade).not.toBeNull();
    // s1 移动输入仍生效（不暂停）
    const posBefore = { ...p1.position };
    world.applyInput("s1", { seq: 100000, moveX: 1, moveY: 0, aimX: 1, aimY: 0, buttons: ATTACK });
    world.step();
    expect(p1.position.x).toBeGreaterThan(posBefore.x); // 升级期间仍可移动
    // s2 不受影响：仍可移动
    const pos2Before = { ...p2.position };
    world.applyInput("s2", { seq: 200000, moveX: 1, moveY: 0, aimX: 1, aimY: 0, buttons: 0 });
    world.step();
    expect(p2.position.x).toBeGreaterThan(pos2Before.x);
  });

  it("12 秒超时自动选择推荐项（文档 3.7）", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    const p = world.getPlayer("s1")!;
    forceOffer(world, "s1");
    expect(p.pendingUpgrade).not.toBeNull();
    const recommend = p.pendingUpgrade!.recommend;
    const ticks = Math.ceil(UPGRADE_CHOICE_TIMEOUT_MS / 50) + 1;
    for (let i = 0; i < ticks; i++) {
      world.step();
    }
    expect(p.pendingUpgrade).toBeNull();
    expect(p.upgrades.get(recommend) ?? 0).toBeGreaterThan(0);
  });

  it("升级效果生效：伤害提升", () => {
    const world = createCombatWorld();
    world.addPlayer("s1", { x: 640, y: 360 });
    const p = world.getPlayer("s1")!;
    // 直接应用伤害升级
    p.upgrades = new Map(p.upgrades).set("up_damage", 1);
    // 攻击并命中敌人：基础伤害=12+3=15；M3 暴击（5%/1.5x）可能使其变为 23
    const enemy = world.spawnEnemy()!;
    enemy.position = { x: 680, y: 360 };
    enemy.hp = 50;
    world.applyInput("s1", attackRight(1, ATTACK));
    // 单步验证第一次命中（循环会持续攻击造成多次命中）
    const events = world.step();
    const hit = events.find((e) => e.kind === "hit");
    expect(hit).toBeDefined();
    const totalHit = (hit as { damage: number }).damage;
    // 命中伤害应为 15（无暴击）或 23（暴击，1.5x 倍率取整）
    expect([15, 23]).toContain(totalHit);
    expect(enemy.hp).toBe(50 - totalHit);
  });
});

// ---------- M3 多敌人 AI / 技能 / 救援 / 难度缩放 ----------

/** M3 全内容世界（含词缀/Boss/难度/救援）。 */
function createM3World(opts: { maxPlayers?: number } = {}) {
  return createWorldSimulation({
    maxPlayers: opts.maxPlayers ?? 4,
    content: {
      character: RANGER,
      weapon: CROSSBOW,
      enemy: CHASER,
      enemies: [CHASER, CHARGER, SHOOTER, TANK, SUPPORT],
      upgrades: [UPGRADE_DAMAGE, UPGRADE_FIRE_RATE],
      affixes: [
        {
          id: "affix_brute",
          contentVersion: 1,
          displayNameKey: "affix.brute.name",
          hpMultiplier: 2,
          speedMultiplier: 1,
          damageMultiplier: 1.5,
          xpMultiplier: 2,
          kind: "brute",
        },
      ],
      boss: {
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
      },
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
    },
  });
}

describe("WorldSimulation M3 多敌人 AI", () => {
  it("冲锋者：预警后加速冲向玩家", () => {
    const world = createM3World();
    world.addPlayer("s1", { x: 640, y: 360 });
    const charger = world.spawnEnemyOfType("enemy_charger", { position: { x: 900, y: 360 } });
    expect(charger).toBeDefined();
    expect(charger!.behaviorType).toBe("charger");
    world.applyInput("s1", { seq: 1, moveX: 0, moveY: 0, aimX: 1, aimY: 0, buttons: 0 });
    let inWindup = false;
    for (let i = 0; i < 100 && !inWindup; i++) {
      world.step();
      inWindup = charger!.aiState === "windup" || charger!.aiState === "charging";
    }
    expect(inWindup).toBe(true);
  });

  it("投射者：保持距离并发射敌人投射物", () => {
    const world = createM3World();
    world.addPlayer("s1", { x: 640, y: 360 });
    const shooter = world.spawnEnemyOfType("enemy_shooter", { position: { x: 900, y: 360 } });
    expect(shooter).toBeDefined();
    world.applyInput("s1", { seq: 1, moveX: 0, moveY: 0, aimX: 1, aimY: 0, buttons: 0 });
    // 统计曾发射过的敌人投射物（投射物命中玩家后会消失）
    let enemyShot = false;
    for (let i = 0; i < 60 && !enemyShot; i++) {
      world.step();
      enemyShot = [...world.projectiles.values()].some((p) => p.ownerType === "enemy");
    }
    expect(enemyShot).toBe(true);
  });

  it("精英敌人获得词缀倍率（生命/经验放大）", () => {
    const world = createM3World();
    world.addPlayer("s1", { x: 640, y: 360 });
    const elite = world.spawnEnemyOfType("enemy_chaser", {
      affixIds: ["affix_brute"],
      position: { x: 100, y: 100 },
    });
    expect(elite).toBeDefined();
    expect(elite!.affixIds).toContain("affix_brute");
    expect(elite!.maxHp).toBe(60);
    expect(elite!.xpValue).toBe(10);
  });

  it("多人难度缩放：敌人生命倍率 = 1 + 0.55*(n-1)", () => {
    const world = createM3World({ maxPlayers: 2 });
    world.addPlayer("s1", { x: 640, y: 360 });
    world.addPlayer("s2", { x: 300, y: 300 });
    const enemy = world.spawnEnemyOfType("enemy_chaser", { position: { x: 100, y: 100 } });
    expect(enemy!.maxHp).toBeCloseTo(46.5);
  });
});

describe("WorldSimulation M3 主动技能", () => {
  it("守卫护盾：吸收伤害不扣血", () => {
    const world = createWorldSimulation({
      content: {
        character: GUARDIAN,
        weapon: CROSSBOW,
        enemy: CHASER,
      },
    });
    world.addPlayer("s1", { x: 640, y: 360 });
    const p = world.getPlayer("s1")!;
    expect(p.maxHp).toBe(144);
    expect(world.triggerActiveSkill("s1")).toBe(true);
    expect(p.shieldRemaining).toBeGreaterThan(0);
    const enemy = world.spawnEnemyOfType("enemy_chaser", { position: { x: 660, y: 360 } });
    expect(enemy).toBeDefined();
    const hpBefore = p.hp;
    for (let i = 0; i < 20; i++) {
      world.step();
    }
    expect(p.hp).toBe(hpBefore);
  });

  it("游侠冲刺：沿瞄准方向快速移动", () => {
    const world = createWorldSimulation({
      content: {
        character: RANGER,
        weapon: CROSSBOW,
        enemy: CHASER,
      },
    });
    world.addPlayer("s1", { x: 640, y: 360 });
    const p = world.getPlayer("s1")!;
    world.applyInput("s1", { seq: 1, moveX: 0, moveY: 0, aimX: 1, aimY: 0, buttons: 0 });
    expect(world.triggerActiveSkill("s1")).toBe(true);
    const before = { ...p.position };
    world.step();
    expect(p.position.x).toBeGreaterThan(before.x);
  });

  it("技能冷却内不可重复触发", () => {
    const world = createWorldSimulation({
      content: { character: GUARDIAN, weapon: CROSSBOW, enemy: CHASER },
    });
    world.addPlayer("s1", { x: 640, y: 360 });
    expect(world.triggerActiveSkill("s1")).toBe(true);
    expect(world.triggerActiveSkill("s1")).toBe(false);
  });
});

describe("WorldSimulation M3 倒地救援", () => {
  it("玩家 hp 归零进入倒地，接触伤害改为 down 事件", () => {
    const world = createM3World();
    world.addPlayer("s1", { x: 640, y: 360 });
    const p = world.getPlayer("s1")!;
    const enemy = world.spawnEnemyOfType("enemy_chaser", { position: { x: 660, y: 360 } });
    expect(enemy).toBeDefined();
    let downSeen = false;
    for (let i = 0; i < 300 && !downSeen; i++) {
      const events = world.step();
      downSeen = events.some((e) => e.kind === "down");
    }
    expect(downSeen).toBe(true);
    expect(p.downed).toBe(true);
    expect(p.hp).toBe(0);
  });

  it("救援：救起 35% 生命 + 2s 无敌", () => {
    const world = createM3World({ maxPlayers: 2 });
    world.addPlayer("s1", { x: 640, y: 360 });
    world.addPlayer("s2", { x: 660, y: 360 });
    const p1 = world.getPlayer("s1")!;
    const p2 = world.getPlayer("s2")!;
    p1.hp = 0;
    p1.downed = true;
    expect(world.startRevive("s2", "s1")).toBe(true);
    let revived = false;
    for (let i = 0; i < 80 && !revived; i++) {
      const events = world.step();
      revived = events.some((e) => e.kind === "revive");
    }
    expect(revived).toBe(true);
    expect(p1.downed).toBe(false);
    expect(p1.hp).toBe(Math.round((p1.maxHp * 35) / 100));
    expect(p1.invincibleMs).toBeGreaterThan(0);
    expect(p2.revivesGiven).toBe(1);
  });

  it("救援者离开范围后救援中断", () => {
    const world = createM3World({ maxPlayers: 2 });
    world.addPlayer("s1", { x: 640, y: 360 });
    world.addPlayer("s2", { x: 660, y: 360 });
    const p1 = world.getPlayer("s1")!;
    const p2 = world.getPlayer("s2")!;
    p1.hp = 0;
    p1.downed = true;
    world.startRevive("s2", "s1");
    p2.position = { x: 1000, y: 100 };
    world.step();
    expect(p1.revivingBy).toBeNull();
    expect(p1.downed).toBe(true);
  });

  it("单人自救：单人倒地按 E 救起 35% 生命 + 2s 无敌，每局一次（文档 3.5）", () => {
    const world = createM3World();
    world.addPlayer("s1", { x: 640, y: 360 });
    const p = world.getPlayer("s1")!;
    p.hp = 0;
    p.downed = true;
    expect(world.selfRevive("s1")).toBe(true);
    expect(p.downed).toBe(false);
    expect(p.hp).toBe(Math.round((p.maxHp * 35) / 100));
    expect(p.invincibleMs).toBeGreaterThan(0);
    expect(p.selfReviveUsed).toBe(true);
    // 第二次倒地后自救已使用，不再生效
    p.hp = 0;
    p.downed = true;
    expect(world.selfRevive("s1")).toBe(false);
    expect(p.downed).toBe(true);
  });

  it("单人自救：多人房间或非倒地玩家不生效", () => {
    const world = createM3World({ maxPlayers: 2 });
    world.addPlayer("s1", { x: 640, y: 360 });
    world.addPlayer("s2", { x: 660, y: 360 });
    const p1 = world.getPlayer("s1")!;
    // 非倒地
    expect(world.selfRevive("s1")).toBe(false);
    // 倒地但房间不止一人（多人由队友救援）
    p1.hp = 0;
    p1.downed = true;
    expect(world.selfRevive("s1")).toBe(false);
    expect(p1.downed).toBe(true);
  });
});

describe("WorldSimulation M3 Boss", () => {
  it("生成 Boss 并执行招式（弹幕环产生敌人投射物）", () => {
    const world = createM3World();
    world.addPlayer("s1", { x: 640, y: 360 });
    const boss = world.spawnEnemyOfType("boss_overlord", { position: { x: 1000, y: 360 } });
    expect(boss).toBeDefined();
    expect(boss!.behaviorType).toBe("boss");
    let ringSeen = false;
    for (let i = 0; i < 120 && !ringSeen; i++) {
      world.step();
      const enemyProjectiles = [...world.projectiles.values()].filter(
        (p) => p.ownerType === "enemy",
      );
      if (enemyProjectiles.length >= 8) {
        ringSeen = true;
      }
    }
    expect(ringSeen).toBe(true);
  });

  it("Boss 近战横扫对范围内玩家造成伤害", () => {
    const world = createM3World();
    world.addPlayer("s1", { x: 1000, y: 360 });
    const p = world.getPlayer("s1")!;
    const boss = world.spawnEnemyOfType("boss_overlord", { position: { x: 1000, y: 360 } });
    expect(boss).toBeDefined();
    const hpBefore = p.hp;
    let playerHit = false;
    for (let i = 0; i < 120 && !playerHit; i++) {
      const events = world.step();
      playerHit = events.some((e) => e.kind === "player_hit");
    }
    expect(playerHit || p.hp < hpBefore).toBe(true);
  });

  it("M3-03 Boss 施法预警：施法前进入 casting 状态且持续 ≥500ms（文档 4.4 可反应）", () => {
    const world = createM3World();
    world.addPlayer("s1", { x: 640, y: 360 });
    const boss = world.spawnEnemyOfType("boss_overlord", { position: { x: 1000, y: 360 } });
    expect(boss).toBeDefined();
    // 初始 aiTimerMs=1000（> 800 预警窗口），未进入 casting
    expect(boss!.aiState).not.toBe("casting");
    let castingSeen = false;
    let castingFrames = 0;
    for (let i = 0; i < 40; i++) {
      world.step();
      if (boss!.aiState === "casting") {
        castingSeen = true;
        castingFrames += 1;
      } else if (castingSeen) {
        break; // 施法已执行，预警窗口结束
      }
    }
    expect(castingSeen).toBe(true);
    // 预警窗口 800ms / 50ms 每帧 = 16 帧；断言 ≥10 帧（≥500ms，满足文档 4.4）
    expect(castingFrames).toBeGreaterThanOrEqual(10);
    // 施法后恢复非 casting（进入冷却）
    expect(boss!.aiState).not.toBe("casting");
  });
});

describe("WorldSimulation M3 奥术脉冲与回旋刃", () => {
  it("奥术脉冲：周围敌人周期受伤", () => {
    const world = createWorldSimulation({
      content: {
        character: RANGER,
        weapon: ARCANE_PULSE,
        enemy: CHASER,
      },
    });
    world.addPlayer("s1", { x: 640, y: 360 });
    const enemy = world.spawnEnemyOfType("enemy_chaser", { position: { x: 660, y: 360 } });
    expect(enemy).toBeDefined();
    world.applyInput("s1", { seq: 1, moveX: 0, moveY: 0, aimX: 1, aimY: 0, buttons: 1 });
    let enemyHit = false;
    for (let i = 0; i < 60 && !enemyHit; i++) {
      const events = world.step();
      enemyHit = events.some((e) => e.kind === "hit");
    }
    expect(enemyHit).toBe(true);
    expect(enemy!.hp).toBeLessThan(enemy!.maxHp);
  });

  it("回旋刃：投射物返回阶段标记", () => {
    const world = createWorldSimulation({
      content: {
        character: RANGER,
        weapon: BOOMERANG,
        enemy: CHASER,
      },
    });
    world.addPlayer("s1", { x: 640, y: 360 });
    world.applyInput("s1", { seq: 1, moveX: 0, moveY: 0, aimX: 1, aimY: 0, buttons: 1 });
    world.step();
    const proj = [...world.projectiles.values()][0];
    expect(proj).toBeDefined();
    expect(proj!.weaponId).toBe("weapon_boomerang");
    for (let i = 0; i < 60; i++) {
      world.step();
    }
    const projAfter = [...world.projectiles.values()][0];
    if (projAfter) {
      expect(projAfter.returning).toBe(true);
    }
  });
});

describe("WorldSimulation 环绕飞刃副技能", () => {
  function createOrbitWorld() {
    return createWorldSimulation({
      bounds: { x: 0, y: 0, width: 1280, height: 720 },
      seed: 7,
      content: {
        character: RANGER,
        weapon: CROSSBOW,
        weapons: [CROSSBOW, ORBITING_BLADE],
        enemy: CHASER,
        upgrades: [
          UPGRADE_ORBIT_BLADE,
          UPGRADE_ORBIT_BLADE_COUNT,
          UPGRADE_ORBIT_BLADE_DAMAGE,
          UPGRADE_ORBIT_BLADE_REACH,
          UPGRADE_ORBIT_BLADE_HASTE,
        ],
      },
    });
  }

  it("纯函数让多把飞刃均匀分布并随时间旋转", () => {
    const center = { x: 200, y: 300 };
    const first = orbitBladePosition(center, 0, 2, 0, 80, Math.PI);
    const opposite = orbitBladePosition(center, 1, 2, 0, 80, Math.PI);
    const quarterTurn = orbitBladePosition(center, 0, 2, 500, 80, Math.PI);

    expect(first).toEqual({ x: 280, y: 300 });
    expect(opposite.x).toBeCloseTo(120);
    expect(opposite.y).toBeCloseTo(300);
    expect(quarterTurn.x).toBeCloseTo(200);
    expect(quarterTurn.y).toBeCloseTo(380);
  });

  it("未解锁时核心卡固定可见，专属强化不会提前出现", () => {
    const world = createOrbitWorld();
    const player = world.addPlayer("s1", { x: 640, y: 360 });
    player.exp = player.xpToNext;
    const enemy = world.spawnEnemyOfType("enemy_chaser", { position: { x: 680, y: 360 } })!;
    enemy.hp = 1;
    world.applyInput("s1", attackRight(1, ATTACK));
    world.step();

    expect(player.pendingUpgrade?.options).toContain("up_orbit_blade");
    expect(player.pendingUpgrade?.options).not.toContain("up_orbit_blade_count");
    expect(player.pendingUpgrade?.options).not.toContain("up_orbit_blade_damage");
  });

  it("选择核心后生成常驻环刃，同时保留连发弩主武器", () => {
    const world = createOrbitWorld();
    const player = world.addPlayer("s1", { x: 640, y: 360 });
    player.upgrades = new Map([["up_orbit_blade", 1]]);

    world.step();

    const blades = [...world.projectiles.values()].filter(
      (projectile) => projectile.weaponId === "weapon_orbiting_blade",
    );
    expect(player.weaponId).toBe("weapon_crossbow");
    expect(blades).toHaveLength(1);
    expect(Math.hypot(blades[0]!.position.x - 640, blades[0]!.position.y - 360)).toBeCloseTo(76);
  });

  it("数量与轨道升级产生可见的数量、半径和尺寸提升", () => {
    const world = createOrbitWorld();
    const player = world.addPlayer("s1", { x: 640, y: 360 });
    player.upgrades = new Map([
      ["up_orbit_blade", 1],
      ["up_orbit_blade_count", 2],
      ["up_orbit_blade_reach", 2],
    ]);

    world.step();

    const blades = [...world.projectiles.values()].filter(
      (projectile) => projectile.weaponId === "weapon_orbiting_blade",
    );
    expect(blades).toHaveLength(3);
    expect(blades.every((blade) => blade.radius === 17)).toBe(true);
    for (const blade of blades) {
      expect(Math.hypot(blade.position.x - 640, blade.position.y - 360)).toBeCloseTo(104);
    }
  });

  it("投射物满载时淘汰最旧普通投射物并补齐环刃", () => {
    const world = createOrbitWorld();
    const player = world.addPlayer("s1", { x: 640, y: 360 });
    player.upgrades = new Map([["up_orbit_blade", 1]]);
    const projectiles = world.projectiles as Map<string, WorldProjectile>;
    for (let index = 0; index < MAX_PROJECTILES; index += 1) {
      const id = `fill_${index}`;
      projectiles.set(id, {
        id,
        ownerId: "s1",
        ownerType: "player",
        weaponId: "weapon_crossbow",
        position: { x: 100, y: 100 },
        prevPosition: { x: 100, y: 100 },
        velocity: { x: 0, y: 0 },
        damage: 1,
        rangeLeft: 10_000,
        pierceLeft: 0,
        radius: 1,
        returning: false,
      });
    }

    world.step();

    expect(world.projectiles).toHaveLength(MAX_PROJECTILES);
    expect(world.projectiles.has("fill_0")).toBe(false);
    expect(world.projectiles.has("fill_1")).toBe(true);
    expect(world.projectiles.has("orbit_s1_0")).toBe(true);
  });

  it("速度升级从当前相位连续加速而不跳转", () => {
    const world = createOrbitWorld();
    const player = world.addPlayer("s1", { x: 640, y: 360 });
    player.upgrades = new Map([["up_orbit_blade", 1]]);
    world.step();
    world.step();
    player.upgrades = new Map([
      ["up_orbit_blade", 1],
      ["up_orbit_blade_haste", 1],
    ]);

    world.step();

    const blade = world.projectiles.get("orbit_s1_0")!;
    const angle = Math.atan2(blade.position.y - 360, blade.position.x - 640);
    expect(angle).toBeCloseTo(2.6 * 0.05 + (2.6 + 0.6) * 0.05);
  });

  it("数量拓扑改变时不沿旧新刀位连线产生假命中", () => {
    const world = createOrbitWorld();
    const player = world.addPlayer("s1", { x: 640, y: 360 });
    player.upgrades = new Map([
      ["up_orbit_blade", 1],
      ["up_orbit_blade_count", 2],
    ]);
    world.step();
    const oldPosition = { ...world.projectiles.get("orbit_s1_1")!.position };
    const nextPosition = orbitBladePosition(
      player.position,
      1,
      2,
      0,
      ORBITING_BLADE.behavior.type === "orbit" ? ORBITING_BLADE.behavior.orbitRadius : 76,
      0,
      ORBITING_BLADE.behavior.type === "orbit" ? ORBITING_BLADE.behavior.angularSpeed * 0.05 : 0,
    );
    const enemy = world.spawnEnemyOfType("enemy_chaser", {
      position: {
        x: (oldPosition.x + nextPosition.x) / 2,
        y: (oldPosition.y + nextPosition.y) / 2,
      },
    })!;
    enemy.hp = 100;
    player.upgrades = new Map([
      ["up_orbit_blade", 1],
      ["up_orbit_blade_count", 1],
    ]);

    const events = world.step();

    expect(events.some((event) => event.kind === "hit" && event.targetId === enemy.id)).toBe(false);
    expect(enemy.hp).toBe(100);
    expect(world.projectiles.has("orbit_s1_2")).toBe(false);
  });

  it("倒地与战斗重置会清理轨道相位", () => {
    const world = createOrbitWorld();
    const player = world.addPlayer("s1", { x: 640, y: 360 });
    player.upgrades = new Map([["up_orbit_blade", 1]]);
    world.step();
    world.step();
    player.downed = true;
    world.step();
    expect(world.projectiles.has("orbit_s1_0")).toBe(false);

    player.downed = false;
    player.hp = player.maxHp;
    world.step();
    expect(world.projectiles.get("orbit_s1_0")!.position.x).toBeCloseTo(716);
    expect(world.projectiles.get("orbit_s1_0")!.position.y).toBeCloseTo(360);

    world.step();
    world.resetCombatEntities();
    world.step();
    expect(world.projectiles.get("orbit_s1_0")!.position.x).toBeCloseTo(716);
    expect(world.projectiles.get("orbit_s1_0")!.position.y).toBeCloseTo(360);
  });

  it("环刃按独立命中冷却造成伤害，强化后单次伤害明显提升", () => {
    const world = createOrbitWorld();
    const player = world.addPlayer("s1", { x: 640, y: 360 });
    player.upgrades = new Map([
      ["up_orbit_blade", 1],
      ["up_orbit_blade_damage", 2],
    ]);
    const enemy = world.spawnEnemyOfType("enemy_chaser", { position: { x: 716, y: 360 } })!;
    enemy.hp = 100;

    const firstEvents = world.step();
    const firstHit = firstEvents.find((event) => event.kind === "hit");
    expect(firstHit).toBeDefined();
    expect((firstHit as { damage: number }).damage).toBeGreaterThanOrEqual(19);
    const hpAfterFirstHit = enemy.hp;

    for (let tick = 0; tick < 4; tick += 1) {
      world.step();
    }
    expect(enemy.hp).toBe(hpAfterFirstHit);
  });

  it("环刃击杀累计击杀、经验和伤害，并在玩家移除时清理", () => {
    const world = createOrbitWorld();
    const player = world.addPlayer("s1", { x: 640, y: 360 });
    player.upgrades = new Map([["up_orbit_blade", 1]]);
    const enemy = world.spawnEnemyOfType("enemy_chaser", { position: { x: 716, y: 360 } })!;
    enemy.hp = 1;

    const events = world.step();
    expect(events.some((event) => event.kind === "kill")).toBe(true);
    expect(player.kills).toBe(1);
    expect(player.damageDealt).toBe(1);
    expect(player.exp).toBeGreaterThan(0);
    expect(world.enemies.has(enemy.id)).toBe(false);

    expect(world.removePlayer("s1")).toBe(true);
    expect(
      [...world.projectiles.values()].some(
        (projectile) => projectile.weaponId === "weapon_orbiting_blade",
      ),
    ).toBe(false);
  });
});
