import Phaser from "phaser";
import type { EventBridge } from "../bridge/event-bridge.js";
import { computeDirectionInput, inputsEqual, type DirectionInput } from "./input.js";
import { createPredictor, type Predictor } from "../net/prediction.js";
import { createRemoteInterpolator, type RemoteInterpolator } from "../net/interpolation.js";
import {
  createTraumaController,
  flashHit,
  hitStop,
  spawnDamageText,
  type TraumaController,
} from "./feel.js";

/** Phaser 画布/镜头视口尺寸。世界地图由独立边界控制。 */
export const WORLD_WIDTH = 1280;
export const WORLD_HEIGHT = 720;

/** 默认权威地图尺寸；服务端 game.started 可覆盖。 */
export const DEFAULT_WORLD_BOUNDS = { x: 0, y: 0, width: 3840, height: 2160 } as const;

type WorldBounds = { x: number; y: number; width: number; height: number };

/** 扩展相机滚动范围，使玩家到达地图边缘时仍保持在视口中央。 */
export function cameraBoundsForWorld(bounds: WorldBounds): WorldBounds {
  return {
    x: bounds.x - WORLD_WIDTH / 2,
    y: bounds.y - WORLD_HEIGHT / 2,
    width: bounds.width + WORLD_WIDTH,
    height: bounds.height + WORLD_HEIGHT,
  };
}

/** 玩家素材默认朝上，因此朝向向量需额外旋转四分之一圈。 */
export function rotationForAim(aimX: number, aimY: number): number {
  return Math.atan2(aimY, aimX) + Math.PI / 2;
}

/** 玩家位置事件节流间隔（ms）：避免向 React 逐帧推送世界状态。 */
export const POSITION_EMIT_INTERVAL_MS = 100;

/** 玩家移动速度（px/s，与服务端一致；离线演示亦用此值）。 */
const PLAYER_SPEED = 220;

/** 输入发送节流（ms）：变化时立即发送，静止不重复发送（文档 6.3：最高 20-30 次/s）。 */
const INPUT_SEND_INTERVAL_MS = 33;

/** 主攻击按钮位（与协议 BUTTON_PRIMARY_ATTACK 一致）。 */
const BUTTON_PRIMARY_ATTACK = 1 << 0;

/** 素材加载基础路径（apps/web/public/assets/top-down-shooter，M3-02 全量落地）。 */
const ASSET_BASE = "/assets/top-down-shooter";

/** 玩家纹理：characterId → 素材键（Kenney CC0，登记见 ASSET_LEDGER.csv）。 */
const TEX_PLAYER: Record<string, string> = {
  ranger: "sprite_player_ranger",
  guardian: "sprite_player_guardian",
};
/** 玩家渲染 tint：守卫蓝，与游侠默认色区分（不改原图，渲染期染色）。 */
const PLAYER_TINT: Record<string, number> = {
  ranger: 0xffffff,
  guardian: 0x8fc7ff,
};

/** 敌人纹理：行为类型 → 素材键。 */
const TEX_ENEMY: Record<string, string> = {
  chaser: "sprite_enemy_chaser",
  charger: "sprite_enemy_charger",
  shooter: "sprite_enemy_shooter",
  tank: "sprite_enemy_tank",
  support: "sprite_enemy_support",
  boss: "sprite_enemy_boss",
};
/** 敌人渲染 tint（行为类型色，统一色板内区分）。 */
const ENEMY_TINT: Record<string, number> = {
  chaser: 0xffffff,
  charger: 0xff8844,
  shooter: 0xbb88ff,
  tank: 0x99aabb,
  support: 0x55ddaa,
  boss: 0xcc3355,
};
/** 敌人渲染缩放（体型差异：坦克 1.35x、Boss 2.2x）。 */
const ENEMY_SCALE: Record<string, number> = {
  tank: 1.35,
  boss: 2.2,
};

/** 投射物纹理：weaponId → 素材键（Boss/敌人弹幕统一用脉冲视觉）。 */
const TEX_PROJECTILE: Record<string, string> = {
  weapon_crossbow: "projectile_bolt",
  weapon_boomerang: "projectile_boomerang",
  weapon_arcane_pulse: "projectile_pulse",
  weapon_orbiting_blade: "projectile_orbiting_blade",
};
const PROJECTILE_TINT: Record<string, number> = {
  weapon_crossbow: 0xffffff,
  weapon_boomerang: 0x55ddff,
  weapon_arcane_pulse: 0xbb88ff,
  weapon_orbiting_blade: 0xffe7a3,
};
const PROJECTILE_SCALE: Record<string, number> = {
  weapon_crossbow: 1,
  weapon_boomerang: 0.8,
  weapon_arcane_pulse: 0.8,
  weapon_orbiting_blade: 0.62,
};

const TEX_MAP = {
  groundA: "tile_ground_grass_a",
  groundB: "tile_ground_grass_b",
  stone: "tile_ground_stone",
  obstacle: "tile_obstacle_brick",
} as const;

export function orbitBladeVisualScale(radius: number): number {
  const safeRadius = Number.isFinite(radius) ? radius : 13;
  return Phaser.Math.Clamp(0.62 + (safeRadius - 13) * 0.025, 0.62, 0.86);
}

type Position = { x: number; y: number };

/** 将权威环刃坐标转换到角色当前的预测/插值渲染坐标系。 */
export function orbitBladeRenderTarget(
  ownerRendered: Position,
  ownerSnapshot: Position,
  bladeSnapshot: Position,
): Position {
  return {
    x: ownerRendered.x + bladeSnapshot.x - ownerSnapshot.x,
    y: ownerRendered.y + bladeSnapshot.y - ownerSnapshot.y,
  };
}

/** tint 辅助（Phaser 3.90 中 Image/Rectangle 均支持 tint，联合类型未暴露，断言调用）。 */
type TintableSprite = Phaser.GameObjects.Image | Phaser.GameObjects.Rectangle;
function tintSprite(sprite: TintableSprite, color: number): void {
  (sprite as Phaser.GameObjects.Image).setTint(color);
}
function tintFillSprite(sprite: TintableSprite, color: number): void {
  (sprite as Phaser.GameObjects.Image).setTintFill(color);
}
function clearTintSprite(sprite: TintableSprite): void {
  (sprite as Phaser.GameObjects.Image).clearTint();
}

/** 单个敌人渲染对象（sprite + 血条 + 预警 + 精英金框 + Boss 施法圈）。 */
interface EnemyRender {
  sprite: Phaser.GameObjects.Image | Phaser.GameObjects.Rectangle;
  hpBar: Phaser.GameObjects.Graphics;
  warn: Phaser.GameObjects.Text;
  elite: Phaser.GameObjects.Graphics | null;
  /** M3-03 Boss 施法预警圈（Boss 专属；施法时显示扩张红圈）。 */
  castRing: Phaser.GameObjects.Graphics | null;
  radius: number;
  lastHp: number;
}

/** 单个投射物渲染对象（sprite + 旋转速度）。 */
interface ProjectileRender {
  sprite: Phaser.GameObjects.Image | Phaser.GameObjects.Rectangle;
  spin: number;
  orbiting: boolean;
  ownerId: string;
  targetX: number;
  targetY: number;
  orbitOffsetX: number;
  orbitOffsetY: number;
  targetOrbitOffsetX: number;
  targetOrbitOffsetY: number;
  glow: Phaser.GameObjects.Arc | null;
}

/**
 * 世界场景（M1-07/M2-01/M3-02）：
 * - 离线模式：本地演示移动；在线模式：本地预测 + 权威快照校正 + 远端插值；
 * - M2-01：鼠标瞄准 + 自动攻击，渲染敌人与投射物（服务端权威事实）；
 * - M3-02：全量素材纹理渲染（角色/敌人/Boss/投射物）、血条、危险预警、
 *   game-feel 反馈（trauma 屏幕震动 / 伤害数字 / 命中闪光 / hit-stop）。
 *
 * 世界实体放入 worldFx 容器：震动只移动容器（视觉），不移动模拟实体坐标，
 * 与瞄准（getWorldPoint）和碰撞判定保持解耦（skill game-feel 原则）。
 */
export class WorldScene extends Phaser.Scene {
  static readonly KEY = "world";

  private readonly bridge: EventBridge;
  private player!: Phaser.GameObjects.Image | Phaser.GameObjects.Rectangle;
  private mapGround!: Phaser.GameObjects.TileSprite;
  private mapGroundPatches: Phaser.GameObjects.TileSprite[] = [];
  private mapGrid!: Phaser.GameObjects.Graphics;
  private mapBorder!: Phaser.GameObjects.Graphics;
  private worldBounds: WorldBounds = { ...DEFAULT_WORLD_BOUNDS };
  /** 世界实体容器：震动目标（仅视觉偏移，不改变实体权威坐标）。 */
  private worldFx!: Phaser.GameObjects.Container;
  private lastInput: DirectionInput = { up: false, down: false, left: false, right: false };
  private lastEmitAt = 0;
  private lastInputSendAt = 0;

  // M1-07 网络状态
  private connected = false;
  private reconnecting = false;
  private localSessionId: string | null = null;
  private predictor!: Predictor;
  private remotePlayers = new Map<
    string,
    {
      rect: Phaser.GameObjects.Image | Phaser.GameObjects.Rectangle;
      interpolator: RemoteInterpolator;
    }
  >();

  // M2-01 战斗渲染状态（M3-02 扩展为对象）
  private enemies = new Map<string, EnemyRender>();
  private projectiles = new Map<string, ProjectileRender>();
  private obstacles = new Map<string, Phaser.GameObjects.Container>();
  private aim = { x: 1, y: 0 };

  // M3-02 game-feel 状态
  private trauma: TraumaController = createTraumaController({ decay: 1.4, maxOffset: 12 });
  private damageNumbers = true;
  private lastCombatEventId = "";
  private fxClock = 0;
  private readonly unsubscribers: Array<() => void> = [];

  constructor(bridge: EventBridge) {
    super({ key: WorldScene.KEY });
    this.bridge = bridge;
  }

  /** 加载 Kenney 素材（CC0，登记见 docs/assets/ASSET_LEDGER.csv）。 */
  preload(): void {
    const base = ASSET_BASE;
    for (const key of Object.values(TEX_PLAYER)) {
      this.load.image(key, `${base}/${key}.png`);
    }
    for (const key of Object.values(TEX_ENEMY)) {
      this.load.image(key, `${base}/${key}.png`);
    }
    for (const key of Object.values(TEX_PROJECTILE)) {
      this.load.image(key, `${base}/${key}.png`);
    }
    for (const key of Object.values(TEX_MAP)) {
      this.load.image(key, `${base}/${key}.png`);
    }
  }

  create(): void {
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.shutdown, this);
    this.events.once(Phaser.Scenes.Events.DESTROY, this.shutdown, this);
    // 大地图地板：Kenney 草地/石路图块 + 低透明度定位网格 + 权威边界
    this.cameras.main.setBackgroundColor("#151a18");
    this.mapGround = this.add
      .tileSprite(0, 0, 64, 64, TEX_MAP.groundA)
      .setDepth(-1100)
      .setTint(0x738578);
    this.mapGrid = this.add.graphics().setDepth(-1000);
    this.mapBorder = this.add.graphics().setDepth(-999);
    this.drawMapGround();

    // 世界容器：所有实体加入，震动仅移动容器（视觉反馈，不影响实体坐标）
    this.worldFx = this.add.container(0, 0);

    // 本地玩家（优先 Kenney 素材纹理，测试/加载失败回退色块）
    const cx = this.worldBounds.x + this.worldBounds.width / 2;
    const cy = this.worldBounds.y + this.worldBounds.height / 2;
    this.player =
      (this.textures.exists(TEX_PLAYER.ranger ?? "sprite_player_ranger") &&
        this.add.image(cx, cy, TEX_PLAYER.ranger ?? "sprite_player_ranger")) ||
      this.add.rectangle(cx, cy, 32, 32, 0x3498db);
    this.worldFx.add(this.player);

    // 预测器（与权威移动同参数：速度 220、tick 50ms、半径 16）
    this.predictor = createPredictor({
      speed: PLAYER_SPEED,
      tickMs: 50,
      bounds: this.worldBounds,
      radius: 16,
    });

    // 镜头始终跟随本地角色；角色移动由地图相对滚动表现。
    const cameraBounds = cameraBoundsForWorld(this.worldBounds);
    this.cameras.main.setBounds(
      cameraBounds.x,
      cameraBounds.y,
      cameraBounds.width,
      cameraBounds.height,
    );
    this.cameras.main.centerOn(cx, cy);
    this.cameras.main.startFollow(this.player, true, 1, 1);

    // 鼠标瞄准（攻击默认自动连发）
    this.input.on("pointermove", (pointer: Phaser.Input.Pointer) => {
      this.updateAim(pointer);
    });
    this.player.setRotation(rotationForAim(this.aim.x, this.aim.y));

    // 订阅网络事件（卸载由场景生命周期清理）
    this.unsubscribers.push(
      this.bridge.on("net:connected", (payload) => {
        this.connected = true;
        this.localSessionId = payload.sessionId;
      }),
    );
    this.unsubscribers.push(
      this.bridge.on("net:disconnected", () => {
        this.connected = false;
        this.reconnecting = false;
        this.localSessionId = null;
      }),
    );
    this.unsubscribers.push(
      this.bridge.on("net:reconnecting", () => {
        this.connected = false;
        this.reconnecting = true;
      }),
    );
    this.unsubscribers.push(
      this.bridge.on("net:reconnected", (payload) => {
        this.connected = true;
        this.reconnecting = false;
        this.localSessionId = payload.sessionId;
      }),
    );
    this.unsubscribers.push(
      this.bridge.on("net:snapshot", (snapshot) => {
        this.applySnapshot(snapshot);
      }),
    );
    // M3-02 game-feel：战斗表现事件（非权威事实）
    this.unsubscribers.push(
      this.bridge.on("net:combat_event", (event) => {
        this.handleCombatEvent(event);
      }),
    );
    // M3-02 可访问性：降低震动 / 关闭伤害数字
    this.unsubscribers.push(
      this.bridge.on("fx:settings", (settings) => {
        this.trauma.enabled = settings.screenShake;
        this.damageNumbers = settings.damageNumbers;
      }),
    );

    // M3 半随机地图障碍（种子驱动，服务端 game.started 下发）
    this.unsubscribers.push(
      this.bridge.on("game:map_loaded", ({ obstacles, bounds }) => {
        if (bounds) {
          this.applyWorldBounds(bounds);
        }
        // 清理旧障碍
        for (const [, obstacle] of this.obstacles) {
          obstacle.destroy();
        }
        this.obstacles.clear();
        for (const ob of obstacles) {
          const shadow = this.add.rectangle(6, 8, ob.width, ob.height, 0x07100d, 0.35);
          const wall = this.add
            .tileSprite(0, 0, ob.width, ob.height, TEX_MAP.obstacle)
            .setTint(0xb8aaa0);
          const edge = this.add
            .rectangle(0, 0, ob.width, ob.height, 0x000000, 0)
            .setStrokeStyle(2, 0xe2c28f, 0.48);
          const obstacle = this.add.container(ob.x + ob.width / 2, ob.y + ob.height / 2, [
            shadow,
            wall,
            edge,
          ]);
          this.worldFx.add(obstacle);
          this.obstacles.set(ob.id, obstacle);
        }
      }),
    );

    // M3 主动技能（Space）与交互/救援（E）
    const keyboard = this.input.keyboard;
    if (keyboard) {
      keyboard.on("keydown-SPACE", () => {
        this.bridge.emit("game:active_skill", {});
      });
      keyboard.on("keydown-E", () => {
        this.bridge.emit("game:interact", {});
      });
    }

    // 场景就绪通知
    this.bridge.emit("world:ready", { width: WORLD_WIDTH, height: WORLD_HEIGHT });
  }

  shutdown(): void {
    for (const unsubscribe of this.unsubscribers.splice(0)) {
      unsubscribe();
    }
    this.input.removeAllListeners();
    this.input.keyboard?.removeAllListeners();
    this.remotePlayers.clear();
    this.enemies.clear();
    this.projectiles.clear();
    this.obstacles.clear();
    this.mapGroundPatches = [];
    this.lastInput = { up: false, down: false, left: false, right: false };
    this.lastEmitAt = 0;
    this.lastInputSendAt = 0;
    this.lastCombatEventId = "";
    this.fxClock = 0;
  }

  update(_time: number, delta: number): void {
    this.updateAim(this.input.activePointer);
    const keys = this.input.keyboard;
    if (!keys) {
      return;
    }
    const pressed = new Set<string>();
    for (const code of ["W", "A", "S", "D"]) {
      const key = keys.addKey(code);
      if (key.isDown) {
        pressed.add(code);
      }
    }
    const input = computeDirectionInput(pressed);
    if (!inputsEqual(input, this.lastInput)) {
      this.lastInput = input;
      this.bridge.emit("player:input", input);
    }

    // 方向向量
    const vx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const vy = (input.down ? 1 : 0) - (input.up ? 1 : 0);
    const hasInput = vx !== 0 || vy !== 0;

    if (this.connected) {
      this.updateOnline(vx, vy, hasInput, delta);
    } else if (!this.reconnecting) {
      this.updateOffline(vx, vy, hasInput, delta);
    }
    // 断线重连中：角色停住，等待服务端权威状态恢复（任务卡 M1-08）

    // M3-02 game-feel：世界容器震动（trauma 衰减驱动，平滑 sin 采样）
    const shake = this.trauma.update(delta);
    this.worldFx.setPosition(shake.x, shake.y);
    // 危险预警闪烁（windup 敌人 / Boss 施法："!" 呼吸 + 本体红闪 + Boss 施法圈）
    this.fxClock += delta / 1000;
    const pulse = 0.55 + 0.45 * Math.sin(this.fxClock * 14);
    for (const enemy of this.enemies.values()) {
      enemy.warn.setAlpha(pulse);
      // M3-03 Boss 施法圈：扩张红圈（半径随相位波动，明确轮廓 ≥500ms 可反应）
      if (enemy.castRing?.visible) {
        const g = enemy.castRing;
        g.clear();
        const r = enemy.radius + 16 + 8 * Math.sin(this.fxClock * 10);
        g.lineStyle(3, 0xff3333, 0.85);
        g.strokeCircle(enemy.sprite.x, enemy.sprite.y, r);
        g.lineStyle(1, 0xff8888, 0.6);
        g.strokeCircle(enemy.sprite.x, enemy.sprite.y, r + 7);
      }
    }
    // 投射物旋转（回旋刃/奥术脉冲）
    for (const proj of this.projectiles.values()) {
      proj.sprite.rotation += (delta / 1000) * proj.spin;
      if (proj.orbiting) {
        const smoothing = 1 - Math.exp(-delta / 42);
        proj.orbitOffsetX = Phaser.Math.Linear(
          proj.orbitOffsetX,
          proj.targetOrbitOffsetX,
          smoothing,
        );
        proj.orbitOffsetY = Phaser.Math.Linear(
          proj.orbitOffsetY,
          proj.targetOrbitOffsetY,
          smoothing,
        );
        const owner = this.renderedPlayerPosition(proj.ownerId);
        proj.sprite.setPosition(
          owner ? owner.x + proj.orbitOffsetX : proj.targetX,
          owner ? owner.y + proj.orbitOffsetY : proj.targetY,
        );
        proj.glow?.setPosition(proj.sprite.x, proj.sprite.y);
        proj.glow?.setScale(0.92 + 0.12 * Math.sin(this.fxClock * 8));
        proj.glow?.setAlpha(0.34 + 0.12 * Math.sin(this.fxClock * 10));
      }
    }

    // 位置节流推送（非逐帧）
    const now = this.time.now;
    if (now - this.lastEmitAt >= POSITION_EMIT_INTERVAL_MS) {
      this.lastEmitAt = now;
      this.bridge.emit("player:position", {
        x: Math.round(this.player.x),
        y: Math.round(this.player.y),
      });
    }
  }

  /** 在线模式：本地预测立即移动 + 发送输入帧（节流）。 */
  private updateOnline(vx: number, vy: number, hasInput: boolean, delta: number): void {
    const now = this.time.now;

    // 本地预测：立即应用移动（不等服务端确认，降低手感延迟）
    if (hasInput) {
      this.predictor.applyLocalInput({ moveX: vx, moveY: vy }, delta);
      this.player.setPosition(this.predictor.position.x, this.predictor.position.y);
    }

    // 自动连发需要持续发送新的输入序号，服务端仍权威控制武器射速与伤害。
    if (now - this.lastInputSendAt >= INPUT_SEND_INTERVAL_MS) {
      this.lastInputSendAt = now;
      const seq = this.predictor.nextSeq;
      this.bridge.emit("net:send_input", {
        seq,
        moveX: vx,
        moveY: vy,
        aimX: this.aim.x,
        aimY: this.aim.y,
        buttons: BUTTON_PRIMARY_ATTACK,
      });
      this.predictor.enqueueSent({ seq, moveX: vx, moveY: vy });
    }

    // 渲染远端实体（插值/外推）
    this.renderRemotePlayers(now);
  }

  /** 离线模式：本地演示移动（M1-05 行为保留）。 */
  private updateOffline(vx: number, vy: number, hasInput: boolean, delta: number): void {
    if (!hasInput) {
      return;
    }
    const len = Math.hypot(vx, vy);
    this.player.x = Phaser.Math.Clamp(
      this.player.x + ((vx / len) * PLAYER_SPEED * delta) / 1000,
      this.worldBounds.x + 16,
      this.worldBounds.x + this.worldBounds.width - 16,
    );
    this.player.y = Phaser.Math.Clamp(
      this.player.y + ((vy / len) * PLAYER_SPEED * delta) / 1000,
      this.worldBounds.y + 16,
      this.worldBounds.y + this.worldBounds.height - 16,
    );
  }

  private updateAim(pointer: Phaser.Input.Pointer): void {
    const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    const dx = world.x - this.player.x;
    const dy = world.y - this.player.y;
    const length = Math.hypot(dx, dy);
    if (length <= 0) {
      return;
    }
    this.aim = { x: dx / length, y: dy / length };
    this.player.setRotation(rotationForAim(this.aim.x, this.aim.y));
  }

  private applyWorldBounds(bounds: WorldBounds): void {
    this.worldBounds = { ...bounds };
    this.predictor.setBounds(this.worldBounds);
    const cameraBounds = cameraBoundsForWorld(bounds);
    this.cameras.main.setBounds(
      cameraBounds.x,
      cameraBounds.y,
      cameraBounds.width,
      cameraBounds.height,
    );
    this.drawMapGround();
  }

  private drawMapGround(): void {
    const { x, y, width, height } = this.worldBounds;
    const right = x + width;
    const bottom = y + height;
    const step = 64;
    this.mapGround
      .setPosition(x + width / 2, y + height / 2)
      .setSize(width, height)
      .setTilePosition(x, y);
    for (const patch of this.mapGroundPatches) {
      patch.destroy();
    }
    this.mapGroundPatches = [
      this.add
        .tileSprite(
          x + width * 0.24,
          y + height * 0.24,
          width * 0.32,
          height * 0.25,
          TEX_MAP.groundB,
        )
        .setDepth(-1099)
        .setAlpha(0.48)
        .setTint(0x79917d),
      this.add
        .tileSprite(
          x + width * 0.77,
          y + height * 0.71,
          width * 0.29,
          height * 0.27,
          TEX_MAP.groundB,
        )
        .setDepth(-1099)
        .setAlpha(0.42)
        .setTint(0x6c8171),
      this.add
        .tileSprite(x + width / 2, y + height / 2, width * 0.7, 156, TEX_MAP.stone)
        .setDepth(-1098)
        .setAlpha(0.82)
        .setTint(0x8b9895),
      this.add
        .tileSprite(x + width * 0.78, y + height / 2, 132, height * 0.56, TEX_MAP.stone)
        .setDepth(-1098)
        .setAlpha(0.74)
        .setTint(0x85918f),
    ];
    this.mapGrid.clear();
    this.mapGrid.lineStyle(1, 0xd7e4d8, 0.09);
    for (let gridX = x; gridX <= right; gridX += step) {
      this.mapGrid.lineBetween(gridX, y, gridX, bottom);
    }
    for (let gridY = y; gridY <= bottom; gridY += step) {
      this.mapGrid.lineBetween(x, gridY, right, gridY);
    }
    this.mapBorder.clear();
    this.mapBorder.lineStyle(3, 0xf06450, 0.8);
    this.mapBorder.strokeRect(x, y, width, height);
  }

  /** 应用权威快照：本地校正 + 远端插值 + 敌人/投射物/升级/障碍渲染 + HUD 事件。 */
  private applySnapshot(snapshot: {
    receivedAt: number;
    players: Array<{
      sessionId: string;
      displayName: string;
      characterId: string;
      weaponId: string;
      connected: boolean;
      x: number;
      y: number;
      lastProcessedSeq: number;
      hp: number;
      maxHp: number;
      level: number;
      exp: number;
      xpToNext: number;
      kills: number;
      upgrades: Record<string, number>;
      pendingUpgradeOptions: string[];
      downed: boolean;
      downCount: number;
      shieldRemaining: number;
      activeCooldownMs: number;
      activeCooldownMaxMs: number;
      revivesGiven: number;
      invincibleMs: number;
      radius: number;
    }>;
    enemies: Array<{
      id: string;
      typeId: string;
      x: number;
      y: number;
      hp: number;
      maxHp: number;
      radius: number;
      behaviorType: string;
      affixIds: string[];
      aiState: string;
    }>;
    projectiles: Array<{
      id: string;
      ownerId: string;
      ownerType: string;
      weaponId: string;
      x: number;
      y: number;
      radius: number;
    }>;
    obstacles?: Array<{ id: string; x: number; y: number; width: number; height: number }>;
  }): void {
    // M3-02 HUD：队友列表（含本地玩家）与 Boss 血条（每快照驱动，React 节流渲染）
    this.bridge.emit(
      "player:team",
      snapshot.players.map((p) => ({
        sessionId: p.sessionId,
        displayName: p.displayName,
        characterId: p.characterId,
        hp: p.hp,
        maxHp: p.maxHp,
        level: p.level,
        downed: p.downed,
        connected: p.connected,
        isLocal: p.sessionId === this.localSessionId,
      })),
    );
    const boss = snapshot.enemies.find((e) => e.behaviorType === "boss");
    this.bridge.emit("player:boss", boss ? { hp: boss.hp, maxHp: boss.maxHp } : null);

    for (const p of snapshot.players) {
      if (p.sessionId === this.localSessionId) {
        // 本地玩家：权威校正（已确认输入移除 + 未确认重放 + 误差直纠/平滑）
        const result = this.predictor.reconcile({
          x: p.x,
          y: p.y,
          lastProcessedSeq: p.lastProcessedSeq,
        });
        if (result.snapped) {
          this.player.setPosition(result.corrected.x, result.corrected.y);
        }
        // M3-02：角色素材按 characterId 切换（守卫蓝 tint）
        if (this.player instanceof Phaser.GameObjects.Image) {
          const tex = TEX_PLAYER[p.characterId] ?? TEX_PLAYER.ranger ?? "sprite_player_ranger";
          if (this.textures.exists(tex) && this.player.texture.key !== tex) {
            this.player.setTexture(tex);
          }
          tintSprite(this.player, PLAYER_TINT[p.characterId] ?? 0xffffff);
        }
        // 同步 HUD 所需战斗状态
        this.bridge.emit("player:combat", {
          hp: p.hp,
          maxHp: p.maxHp,
          level: p.level,
          exp: p.exp,
          xpToNext: p.xpToNext,
          kills: p.kills,
          downed: p.downed,
          activeCooldownMs: p.activeCooldownMs,
          activeCooldownMaxMs: p.activeCooldownMaxMs,
          shieldRemaining: p.shieldRemaining,
        });
        // M2-02 升级选项同步（权威数据，重连后仍显示；空数组隐藏弹窗）
        this.bridge.emit("player:upgrade_options", {
          options: p.pendingUpgradeOptions,
          upgrades: p.upgrades,
        });
      } else {
        // 远端玩家：快照进入插值缓冲（M3-02 角色素材纹理）
        let remote = this.remotePlayers.get(p.sessionId);
        if (!remote) {
          const tex = TEX_PLAYER[p.characterId] ?? TEX_PLAYER.ranger ?? "sprite_player_ranger";
          const tint = PLAYER_TINT[p.characterId] ?? 0xffffff;
          let sprite: Phaser.GameObjects.Image | Phaser.GameObjects.Rectangle;
          if (this.textures.exists(tex)) {
            sprite = this.add.image(p.x, p.y, tex);
            tintSprite(sprite, tint);
          } else {
            sprite = this.add.rectangle(p.x, p.y, 32, 32, tint);
          }
          this.worldFx.add(sprite);
          const interpolator = createRemoteInterpolator({ delayMs: 100 });
          remote = { rect: sprite, interpolator };
          this.remotePlayers.set(p.sessionId, remote);
        }
        remote.interpolator.push({ t: snapshot.receivedAt, x: p.x, y: p.y });
      }
    }

    // 敌人渲染（全量对齐；M3-02 素材纹理 + tint/缩放 + 血条 + 精英金框 + 危险预警）
    this.syncEnemies(snapshot.enemies);
    // 投射物渲染（全量对齐；M3-02 按 weaponId 选纹理）
    this.syncProjectiles(snapshot.projectiles, snapshot.players);
  }

  /** 敌人全量对齐渲染（M3-02）。 */
  private syncEnemies(
    enemies: Array<{
      id: string;
      typeId: string;
      x: number;
      y: number;
      hp: number;
      maxHp: number;
      radius: number;
      behaviorType: string;
      affixIds: string[];
      aiState: string;
    }>,
  ): void {
    const ids = new Set(enemies.map((e) => e.id));
    for (const [id, render] of this.enemies) {
      if (!ids.has(id)) {
        render.sprite.destroy();
        render.hpBar.destroy();
        render.warn.destroy();
        render.elite?.destroy();
        render.castRing?.destroy();
        this.enemies.delete(id);
      }
    }
    for (const e of enemies) {
      let render = this.enemies.get(e.id);
      if (!render) {
        const behavior = e.behaviorType;
        const tex = TEX_ENEMY[behavior] ?? TEX_ENEMY.chaser ?? "sprite_enemy_chaser";
        const tint = ENEMY_TINT[behavior] ?? 0xffffff;
        const scale = ENEMY_SCALE[behavior] ?? 1;
        let sprite: Phaser.GameObjects.Image | Phaser.GameObjects.Rectangle;
        if (this.textures.exists(tex)) {
          sprite = this.add.image(e.x, e.y, tex);
          tintSprite(sprite, tint);
          if (scale !== 1) {
            sprite.setScale(scale);
          }
        } else {
          const size = behavior === "boss" ? e.radius * 2.4 : e.radius * 2;
          sprite = this.add.rectangle(e.x, e.y, size, size, tint);
        }
        this.worldFx.add(sprite);

        const hpBar = this.add.graphics();
        this.worldFx.add(hpBar);

        const warn = this.add
          .text(e.x, e.y - e.radius - 18, "!", {
            fontFamily: "monospace",
            fontSize: "20px",
            color: "#ff3333",
            fontStyle: "bold",
            stroke: "#000000",
            strokeThickness: 3,
          })
          .setOrigin(0.5)
          .setDepth(900);
        warn.setVisible(false);
        this.worldFx.add(warn);

        // 精英金框（词缀 ≥1）
        let elite: Phaser.GameObjects.Graphics | null = null;
        if (e.affixIds.length > 0) {
          elite = this.add.graphics();
          elite.lineStyle(2, 0xffd700, 0.9);
          elite.strokeCircle(e.x, e.y, e.radius + 5);
          this.worldFx.add(elite);
        }

        // M3-03 Boss 施法预警圈（Boss 专属，施法时显示扩张红圈）
        let castRing: Phaser.GameObjects.Graphics | null = null;
        if (behavior === "boss") {
          castRing = this.add.graphics();
          castRing.setVisible(false);
          this.worldFx.add(castRing);
        }

        render = { sprite, hpBar, warn, elite, castRing, radius: e.radius, lastHp: e.hp };
        this.enemies.set(e.id, render);
      }
      render.sprite.setPosition(e.x, e.y);
      // 受伤后显示血条（未受伤隐藏，减少噪点）
      if (e.hp < e.maxHp && e.hp !== render.lastHp) {
        this.drawEnemyHpBar(render.hpBar, e.x, e.y, e.radius, e.hp, e.maxHp);
      } else if (e.hp >= e.maxHp) {
        render.hpBar.clear();
      }
      render.lastHp = e.hp;
      render.radius = e.radius;
      // 精英金框跟随
      if (render.elite) {
        render.elite.clear();
        render.elite.lineStyle(2, 0xffd700, 0.9);
        render.elite.strokeCircle(e.x, e.y, e.radius + 5);
      }
      // M3-03 危险预警：windup 蓄力（冲锋者）或 casting（Boss 施法前摇），
      // 均满足文档 4.4 至少 500ms 可反应（服务端 windup=800ms、casting=800ms 窗口）。
      const windingUp = e.aiState === "windup";
      const bossCasting = e.behaviorType === "boss" && e.aiState === "casting";
      render.warn.setVisible(windingUp || bossCasting);
      render.warn.setPosition(e.x, e.y - e.radius - 20);
      // 施法圈：显示时由 update 每帧绘制扩张红圈
      if (render.castRing) {
        render.castRing.setVisible(bossCasting);
      }
      // 预警本体红闪
      if (windingUp || bossCasting) {
        tintFillSprite(render.sprite, 0xff4444);
      } else {
        clearTintSprite(render.sprite);
        tintSprite(render.sprite, ENEMY_TINT[e.behaviorType] ?? 0xffffff);
      }
    }
  }

  /** 绘制敌人血条（黑底 + 红条，位于头顶）。 */
  private drawEnemyHpBar(
    g: Phaser.GameObjects.Graphics,
    x: number,
    y: number,
    radius: number,
    hp: number,
    maxHp: number,
  ): void {
    g.clear();
    const w = Math.max(16, radius * 2);
    const h = 4;
    const bx = x - w / 2;
    const by = y - radius - 14;
    const pct = maxHp > 0 ? Math.max(0, Math.min(1, hp / maxHp)) : 0;
    g.fillStyle(0x000000, 0.65);
    g.fillRect(bx, by, w, h);
    g.fillStyle(0xe74c3c, 1);
    g.fillRect(bx, by, w * pct, h);
  }

  /** 投射物全量对齐渲染（M3-02：按 weaponId 选纹理与旋转）。 */
  private syncProjectiles(
    projectiles: Array<{
      id: string;
      ownerId: string;
      ownerType: string;
      weaponId: string;
      x: number;
      y: number;
      radius: number;
    }>,
    players: Array<{ sessionId: string; x: number; y: number }>,
  ): void {
    const playerSnapshots = new Map(players.map((player) => [player.sessionId, player]));
    const ids = new Set(projectiles.map((p) => p.id));
    for (const [id, render] of this.projectiles) {
      if (!ids.has(id)) {
        render.sprite.destroy();
        render.glow?.destroy();
        this.projectiles.delete(id);
      }
    }
    for (const p of projectiles) {
      let render = this.projectiles.get(p.id);
      if (!render) {
        // 敌人来源（Boss 弹幕环等）统一用奥术脉冲视觉
        const weaponId =
          p.ownerType === "enemy" ? "weapon_arcane_pulse" : (p.weaponId ?? "weapon_crossbow");
        const tex = TEX_PROJECTILE[weaponId] ?? TEX_PROJECTILE.weapon_crossbow ?? "projectile_bolt";
        const tint = PROJECTILE_TINT[weaponId] ?? 0xffffff;
        const scale = PROJECTILE_SCALE[weaponId] ?? 1;
        const orbiting = weaponId === "weapon_orbiting_blade";
        const ownerSnapshot = playerSnapshots.get(p.ownerId);
        const ownerRendered = this.renderedPlayerPosition(p.ownerId) ?? ownerSnapshot;
        const initialTarget =
          orbiting && ownerSnapshot && ownerRendered
            ? orbitBladeRenderTarget(ownerRendered, ownerSnapshot, p)
            : p;
        const orbitOffsetX = ownerSnapshot ? p.x - ownerSnapshot.x : 0;
        const orbitOffsetY = ownerSnapshot ? p.y - ownerSnapshot.y : 0;
        let sprite: Phaser.GameObjects.Image | Phaser.GameObjects.Rectangle;
        if (this.textures.exists(tex)) {
          sprite = this.add.image(initialTarget.x, initialTarget.y, tex);
          tintSprite(sprite, tint);
          sprite.setScale(orbiting ? orbitBladeVisualScale(p.radius) : scale);
        } else {
          sprite = this.add.rectangle(
            initialTarget.x,
            initialTarget.y,
            p.radius * 2,
            p.radius * 2,
            tint,
          );
        }
        sprite.setDepth(orbiting ? 720 : 500);
        this.worldFx.add(sprite);
        const glow = orbiting
          ? this.add
              .circle(initialTarget.x, initialTarget.y, Math.max(17, p.radius + 5), 0xffc857, 0.34)
              .setDepth(710)
          : null;
        if (glow) {
          glow.setStrokeStyle(2, 0xfff0b8, 0.72);
          this.worldFx.addAt(glow, Math.max(0, this.worldFx.getIndex(sprite)));
        }
        const spin =
          weaponId === "weapon_orbiting_blade"
            ? 13
            : weaponId === "weapon_boomerang"
              ? 9
              : weaponId === "weapon_arcane_pulse"
                ? 5
                : 0;
        render = {
          sprite,
          spin,
          orbiting,
          ownerId: p.ownerId,
          targetX: p.x,
          targetY: p.y,
          orbitOffsetX,
          orbitOffsetY,
          targetOrbitOffsetX: orbitOffsetX,
          targetOrbitOffsetY: orbitOffsetY,
          glow,
        };
        this.projectiles.set(p.id, render);
      }
      render.ownerId = p.ownerId;
      render.targetX = p.x;
      render.targetY = p.y;
      if (render.orbiting) {
        const ownerSnapshot = playerSnapshots.get(p.ownerId);
        if (ownerSnapshot) {
          render.targetOrbitOffsetX = p.x - ownerSnapshot.x;
          render.targetOrbitOffsetY = p.y - ownerSnapshot.y;
        }
        render.sprite.setScale(orbitBladeVisualScale(p.radius));
        render.glow?.setRadius(Math.max(17, p.radius + 5));
      } else {
        render.sprite.setPosition(p.x, p.y);
      }
    }
  }

  /** 用插值器采样渲染远端实体。 */
  private renderRemotePlayers(now: number): void {
    for (const { rect, interpolator } of this.remotePlayers.values()) {
      const pos = interpolator.sample(now);
      rect.setPosition(pos.x, pos.y);
    }
  }

  private renderedPlayerPosition(sessionId: string): Position | null {
    if (sessionId === this.localSessionId) {
      return { x: this.player.x, y: this.player.y };
    }
    const remote = this.remotePlayers.get(sessionId)?.rect;
    return remote ? { x: remote.x, y: remote.y } : null;
  }

  /**
   * M3-02 game-feel：战斗表现事件反馈（skill game-feel 原则：短暂、分级、可关闭）。
   * - player_hit（本地）：medium——震动 0.45 + 相机红闪 + hit-stop + 红色伤害数字；
   * - hit（命中敌人）：small——震动 0.08 + 目标闪白 + 白色伤害数字；
   * - kill：small-medium——震动 0.18 + 金色"击杀"；
   * - down/revive：合作反馈飘字。
   * eventId 去重（重放/同 tick 重复广播只反馈一次）。
   */
  private handleCombatEvent(event: {
    eventId: string;
    type: "hit" | "kill" | "down" | "revive" | "player_hit";
    actorId?: string;
    targetId?: string;
    position: { x: number; y: number };
    damage?: number;
  }): void {
    if (event.eventId === this.lastCombatEventId) {
      return;
    }
    this.lastCombatEventId = event.eventId;
    const { x, y } = event.position;

    switch (event.type) {
      case "player_hit": {
        // 仅本地受击触发全套反馈（其他玩家受击不干扰本屏）
        if (event.targetId !== this.localSessionId) {
          return;
        }
        this.trauma.addTrauma(0.45);
        this.cameras.main.flash(90, 255, 60, 60);
        if (this.trauma.enabled) {
          hitStop(this, 50, 0.25);
        }
        if (this.damageNumbers && event.damage !== undefined) {
          spawnDamageText(this, x, y, `-${event.damage}`, {
            color: "#ff6b6b",
            container: this.worldFx,
          });
        }
        break;
      }
      case "hit": {
        this.trauma.addTrauma(0.08);
        const target = this.enemies.get(event.targetId ?? "");
        if (target) {
          flashHit(this, target.sprite, 80);
        }
        if (this.damageNumbers && event.damage !== undefined) {
          spawnDamageText(this, x, y, `${event.damage}`, {
            color: "#ffffff",
            container: this.worldFx,
          });
        }
        break;
      }
      case "kill": {
        this.trauma.addTrauma(0.18);
        if (this.damageNumbers) {
          spawnDamageText(this, x, y, "击杀", {
            color: "#ffd700",
            fontSize: 16,
            container: this.worldFx,
          });
        }
        break;
      }
      case "down":
        if (this.damageNumbers) {
          spawnDamageText(this, x, y, "倒地!", {
            color: "#ff6b6b",
            fontSize: 16,
            container: this.worldFx,
          });
        }
        break;
      case "revive":
        if (this.damageNumbers) {
          spawnDamageText(this, x, y, "救起!", {
            color: "#2ecc71",
            fontSize: 16,
            container: this.worldFx,
          });
        }
        break;
    }
  }
}

/** 菜单场景：按 Enter 进入世界（演示场景切换与事件桥）。 */
export class MenuScene extends Phaser.Scene {
  static readonly KEY = "menu";

  private readonly bridge: EventBridge;

  constructor(bridge: EventBridge) {
    super({ key: MenuScene.KEY });
    this.bridge = bridge;
  }

  create(): void {
    this.cameras.main.setBackgroundColor("#10131c");
    this.add
      .text(WORLD_WIDTH / 2, WORLD_HEIGHT / 2 - 20, "RogueLink", {
        fontSize: "56px",
        color: "#ecf0f1",
        fontStyle: "bold",
      })
      .setOrigin(0.5);
    this.add
      .text(WORLD_WIDTH / 2, WORLD_HEIGHT / 2 + 50, "按 Enter 进入世界（空地图演示）", {
        fontSize: "20px",
        color: "#95a5a6",
      })
      .setOrigin(0.5);

    const enterKey = this.input.keyboard?.addKey(Phaser.Input.Keyboard.KeyCodes.ENTER);
    enterKey?.on("down", () => {
      this.scene.start(WorldScene.KEY);
    });
  }
}
