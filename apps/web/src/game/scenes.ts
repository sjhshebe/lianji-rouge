import Phaser from "phaser";
import type { EventBridge } from "../bridge/event-bridge.js";
import { computeDirectionInput, inputsEqual, type DirectionInput } from "./input.js";
import { createPredictor, type Predictor } from "../net/prediction.js";
import { createRemoteInterpolator, type RemoteInterpolator } from "../net/interpolation.js";

/** 世界场景固定尺寸（任务卡#5：1280×720 最低目标）。 */
export const WORLD_WIDTH = 1280;
export const WORLD_HEIGHT = 720;

/** 玩家位置事件节流间隔（ms）：避免向 React 逐帧推送世界状态。 */
export const POSITION_EMIT_INTERVAL_MS = 100;

/** 玩家移动速度（px/s，与服务端一致；离线演示亦用此值）。 */
const PLAYER_SPEED = 220;

/** 输入发送节流（ms）：变化时立即发送，静止不重复发送（文档 6.3：最高 20-30 次/s）。 */
const INPUT_SEND_INTERVAL_MS = 33;

/** 主攻击按钮位（与协议 BUTTON_PRIMARY_ATTACK 一致）。 */
const BUTTON_PRIMARY_ATTACK = 1 << 0;

/** 素材纹理 key（与 content-schema assetKeys / assets/processed 对应）。 */
const TEX_PLAYER = "sprite_player_ranger";
const TEX_ENEMY = "sprite_enemy_chaser";
const TEX_PROJECTILE = "projectile_bolt";
/** 素材加载基础路径（apps/web/public/assets/top-down-shooter）。 */
const ASSET_BASE = "/assets/top-down-shooter";

/**
 * 世界场景（M1-07/M2-01）：
 * - 离线模式：本地演示移动（同 M1-05）；
 * - 在线模式：本地预测立即移动 + 权威快照校正（Predictor），
 *   远端实体按 100ms 快照缓冲插值渲染（RemoteInterpolator）；
 * - M2-01：鼠标瞄准 + 左键攻击，渲染敌人与投射物（服务端权威事实）。
 *
 * 键盘对象跟随场景生命周期，Phaser 在场景切换时自动清理。
 */
export class WorldScene extends Phaser.Scene {
  static readonly KEY = "world";

  private readonly bridge: EventBridge;
  private player!: Phaser.GameObjects.Rectangle | Phaser.GameObjects.Image;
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
    { rect: Phaser.GameObjects.Rectangle; interpolator: RemoteInterpolator }
  >();

  // M2-01 战斗渲染状态
  private enemies = new Map<string, Phaser.GameObjects.Rectangle>();
  private projectiles = new Map<string, Phaser.GameObjects.Rectangle>();
  private obstacles = new Map<string, Phaser.GameObjects.Rectangle>();
  private aim = { x: 1, y: 0 };
  private attackHeld = false;

  constructor(bridge: EventBridge) {
    super({ key: WorldScene.KEY });
    this.bridge = bridge;
  }

  /** 加载 Kenney 素材（CC0，登记见 docs/assets/ASSET_LEDGER.csv）。 */
  preload(): void {
    this.load.image(TEX_PLAYER, `${ASSET_BASE}/sprite_player_ranger.png`);
    this.load.image(TEX_ENEMY, `${ASSET_BASE}/sprite_enemy_chaser.png`);
    this.load.image(TEX_PROJECTILE, `${ASSET_BASE}/projectile_bolt.png`);
  }

  create(): void {
    // 空地图地板：淡色网格
    this.cameras.main.setBackgroundColor("#1b1f2a");
    const grid = this.add.graphics();
    grid.lineStyle(1, 0x2a3040, 0.6);
    const step = 40;
    for (let x = 0; x <= WORLD_WIDTH; x += step) {
      grid.lineBetween(x, 0, x, WORLD_HEIGHT);
    }
    for (let y = 0; y <= WORLD_HEIGHT; y += step) {
      grid.lineBetween(0, y, WORLD_WIDTH, y);
    }

    // 世界边界（红框）
    const bounds = this.add.graphics();
    bounds.lineStyle(3, 0xe74c3c, 1);
    bounds.strokeRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

    // 本地玩家（优先 Kenney 素材纹理，测试/加载失败回退色块）
    this.player =
      (this.textures.exists(TEX_PLAYER) &&
        this.add.image(WORLD_WIDTH / 2, WORLD_HEIGHT / 2, TEX_PLAYER)) ||
      this.add.rectangle(WORLD_WIDTH / 2, WORLD_HEIGHT / 2, 32, 32, 0x3498db);

    // 预测器（与权威移动同参数：速度 220、tick 50ms、半径 16）
    this.predictor = createPredictor({
      speed: PLAYER_SPEED,
      tickMs: 50,
      bounds: { x: 0, y: 0, width: WORLD_WIDTH, height: WORLD_HEIGHT },
      radius: 16,
    });

    // 鼠标瞄准 + 左键攻击（M2-01）
    this.input.on("pointermove", (pointer: Phaser.Input.Pointer) => {
      const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
      const dx = world.x - this.player.x;
      const dy = world.y - this.player.y;
      const len = Math.hypot(dx, dy);
      if (len > 0) {
        this.aim = { x: dx / len, y: dy / len };
      }
    });
    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      if (pointer.leftButtonDown()) {
        this.attackHeld = true;
      }
    });
    this.input.on("pointerup", (pointer: Phaser.Input.Pointer) => {
      if (!pointer.leftButtonDown()) {
        this.attackHeld = false;
      }
    });

    // 订阅网络事件（卸载由场景生命周期清理）
    this.bridge.on("net:connected", (payload) => {
      this.connected = true;
      this.localSessionId = payload.sessionId;
    });
    this.bridge.on("net:disconnected", () => {
      this.connected = false;
      this.reconnecting = false;
      this.localSessionId = null;
    });
    this.bridge.on("net:reconnecting", () => {
      this.connected = false;
      this.reconnecting = true;
    });
    this.bridge.on("net:reconnected", (payload) => {
      this.connected = true;
      this.reconnecting = false;
      this.localSessionId = payload.sessionId;
    });
    this.bridge.on("net:snapshot", (snapshot) => {
      this.applySnapshot(snapshot);
    });

    // M3 半随机地图障碍（种子驱动，服务端 game.started 下发）
    this.bridge.on("game:map_loaded", ({ obstacles }) => {
      // 清理旧障碍
      for (const [, rect] of this.obstacles) {
        rect.destroy();
      }
      this.obstacles.clear();
      for (const ob of obstacles) {
        const rect = this.add.rectangle(
          ob.x + ob.width / 2,
          ob.y + ob.height / 2,
          ob.width,
          ob.height,
          0x3d4a63,
        );
        rect.setStrokeStyle(2, 0x5a6b8c);
        this.obstacles.set(ob.id, rect);
      }
    });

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

  update(_time: number, delta: number): void {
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
      this.updateOnline(input, vx, vy, hasInput, delta);
    } else if (!this.reconnecting) {
      this.updateOffline(vx, vy, hasInput, delta);
    }
    // 断线重连中：角色停住，等待服务端权威状态恢复（任务卡 M1-08）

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
  private updateOnline(
    input: DirectionInput,
    vx: number,
    vy: number,
    hasInput: boolean,
    delta: number,
  ): void {
    void input;
    const now = this.time.now;

    // 本地预测：立即应用移动（不等服务端确认，降低手感延迟）
    if (hasInput) {
      this.predictor.applyLocalInput({ moveX: vx, moveY: vy }, delta);
      this.player.setPosition(this.predictor.position.x, this.predictor.position.y);
    }

    // 发送输入帧：输入变化/持续移动/攻击时按间隔发送（含瞄准与按键位）
    const sending = hasInput || this.attackHeld;
    if (sending && now - this.lastInputSendAt >= INPUT_SEND_INTERVAL_MS) {
      this.lastInputSendAt = now;
      const seq = this.predictor.nextSeq;
      const buttons = this.attackHeld ? BUTTON_PRIMARY_ATTACK : 0;
      this.bridge.emit("net:send_input", {
        seq,
        moveX: vx,
        moveY: vy,
        aimX: this.aim.x,
        aimY: this.aim.y,
        buttons,
      });
      if (hasInput) {
        this.predictor.enqueueSent({ seq, moveX: vx, moveY: vy });
      }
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
      16,
      WORLD_WIDTH - 16,
    );
    this.player.y = Phaser.Math.Clamp(
      this.player.y + ((vy / len) * PLAYER_SPEED * delta) / 1000,
      16,
      WORLD_HEIGHT - 16,
    );
  }

  /** 应用权威快照：本地校正 + 远端插值 + 敌人/投射物/升级/障碍渲染。 */
  private applySnapshot(snapshot: {
    receivedAt: number;
    players: Array<{
      sessionId: string;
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
    }>;
    projectiles: Array<{ id: string; ownerId: string; x: number; y: number; radius: number }>;
    obstacles?: Array<{ id: string; x: number; y: number; width: number; height: number }>;
  }): void {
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
        // 同步 HUD 所需战斗状态
        this.bridge.emit("player:combat", {
          hp: p.hp,
          maxHp: p.maxHp,
          level: p.level,
          exp: p.exp,
          xpToNext: p.xpToNext,
          kills: p.kills,
          downed: p.downed,
          activeCooldownMs: 0,
          shieldRemaining: 0,
        });
        // M2-02 升级选项同步（权威数据，重连后仍显示；空数组隐藏弹窗）
        this.bridge.emit("player:upgrade_options", {
          options: p.pendingUpgradeOptions,
          upgrades: p.upgrades,
        });
      } else {
        // 远端玩家：快照进入插值缓冲
        let remote = this.remotePlayers.get(p.sessionId);
        if (!remote) {
          const rect = this.add.rectangle(p.x, p.y, 32, 32, 0xe67e22);
          const interpolator = createRemoteInterpolator({ delayMs: 100 });
          remote = { rect, interpolator };
          this.remotePlayers.set(p.sessionId, remote);
        }
        remote.interpolator.push({ t: snapshot.receivedAt, x: p.x, y: p.y });
      }
    }

    // 敌人渲染（全量对齐；M3 按行为类型着色，精英描边，Boss 大块）
    const enemyIds = new Set(snapshot.enemies.map((e) => e.id));
    for (const [id, rect] of this.enemies) {
      if (!enemyIds.has(id)) {
        rect.destroy();
        this.enemies.delete(id);
      }
    }
    const ENEMY_COLORS: Record<string, number> = {
      chaser: 0xe74c3c,
      charger: 0xe67e22,
      shooter: 0x9b59b6,
      tank: 0x2c3e50,
      support: 0x16a085,
      boss: 0x8e44ad,
    };
    for (const e of snapshot.enemies) {
      let rect = this.enemies.get(e.id);
      if (!rect) {
        const color = ENEMY_COLORS[e.behaviorType] ?? 0xe74c3c;
        const size = e.behaviorType === "boss" ? e.radius * 2.4 : e.radius * 2;
        rect = this.add.rectangle(e.x, e.y, size, size, color);
        rect.setStrokeStyle(e.affixIds.length > 0 ? 3 : 0, 0xffd700); // 精英金边
        this.enemies.set(e.id, rect);
      }
      rect.setPosition(e.x, e.y);
      rect.setFillStyle(e.hp > 0 ? (ENEMY_COLORS[e.behaviorType] ?? 0xe74c3c) : 0x2c3e50);
    }

    // 投射物渲染（全量对齐）
    const projectileIds = new Set(snapshot.projectiles.map((p) => p.id));
    for (const [id, rect] of this.projectiles) {
      if (!projectileIds.has(id)) {
        rect.destroy();
        this.projectiles.delete(id);
      }
    }
    for (const p of snapshot.projectiles) {
      let rect = this.projectiles.get(p.id);
      if (!rect) {
        rect = this.add.rectangle(p.x, p.y, p.radius * 2, p.radius * 2, 0xf1c40f);
        this.projectiles.set(p.id, rect);
      }
      rect.setPosition(p.x, p.y);
    }
  }

  /** 用插值器采样渲染远端实体。 */
  private renderRemotePlayers(now: number): void {
    for (const { rect, interpolator } of this.remotePlayers.values()) {
      const pos = interpolator.sample(now);
      rect.setPosition(pos.x, pos.y);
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
