import { Room, type Client } from "@colyseus/core";
import {
  ClientLoadedMessageSchema,
  ClientPingMessageSchema,
  GameInteractMessageSchema,
  InputFrameSchema,
  UpgradeChooseMessageSchema,
} from "@roguelink/protocol";
import { errorMessage, isErrorCode, type ErrorCode } from "@roguelink/protocol";
import {
  CONTENT_VERSION,
  VALIDATED_CONTENT,
  getCharacter,
  getEnemy,
  getWeapon,
} from "@roguelink/content-schema";
import { LobbyLogic, LobbyLogicError } from "./lobby-logic.ts";
import { EnemySchema, MatchRoomState, PlayerSchema, ProjectileSchema } from "./schema.ts";
import type { SeatRegistry } from "./seat-registry.ts";
import { createFixedTimestep, type FixedTimestep } from "./fixed-timestep.ts";
import {
  createWorldSimulation,
  type CombatEvent,
  type WorldSimulation,
  type WorldInput,
} from "./world-simulation.ts";
import { InMemoryRunStore, type RunStore } from "./run-store.ts";
import { performance } from "node:perf_hooks";
import type { MetricsRegistry, RoomPhaseCounts } from "../metrics.ts";

export interface MatchRoomConfig {
  /** 房间码（REST 建房时作为 Colyseus roomId）；joinOrCreate 快捷流程可为空，由 Colyseus 分配。 */
  code?: string;
  seatRegistry: SeatRegistry;
  idleTimeoutMs?: number;
  /** 房间最大玩家数，默认 4（文档 2.1：2-4 人）。 */
  maxPlayers?: number;
  /** Formal room-code rooms must not be selected by public join/joinOrCreate. */
  privateRoom?: boolean;
  /** 对局持久化存储（M4-01：结算写入 runs/reward_grants）。默认内存实现。 */
  runStore?: RunStore;
  /** M4-02 运行指标（Tick 耗时/结算/房间阶段；缺省不采集）。 */
  metrics?: MetricsRegistry;
}

/** Room 泛型：state 同步给客户端，metadata 为房间配置，client 为传输层客户端类型。 */
export interface MatchRoomSchema {
  state: MatchRoomState;
  metadata: MatchRoomConfig;
  client: Client;
}

/**
 * 对局房间（Colyseus）：薄封装 LobbyLogic，负责 Schema 同步、消息路由与资源清理。
 * 对局开始（IN_GAME）后不接受新玩家（seat 已消费 + phase 校验）。
 */
export class MatchRoom extends Room<MatchRoomSchema> {
  /** 断线重连宽限期（秒），与任务卡 M1-08 验收一致：60 秒内回到原角色与局面。 */
  private static readonly RECONNECT_WINDOW_SECONDS = 60;
  /** 全员断线后房间最大存活时间（毫秒），与重连宽限期一致。 */
  private static readonly ALL_DISCONNECTED_TIMEOUT_MS = 60_000;
  /** 局长时长（毫秒）：默认 18 分钟内容配置；可用 GAME_RUN_DURATION_MS 环境变量覆盖（M3-03 验收用，文档 3.2 局长作为配置项）。 */
  private static readonly RUN_DURATION_MS =
    Number(process.env.GAME_RUN_DURATION_MS) > 0
      ? Number(process.env.GAME_RUN_DURATION_MS)
      : VALIDATED_CONTENT.run.durationMs;
  /**
   * M3-03 阶段时间线：局长时长被 GAME_RUN_DURATION_MS 覆盖时，波次 startAtMs 按比例缩放，
   * 保证短时验收局仍经历全部 5 阶段（精英×2→Boss）；默认 1:1 与内容配置一致。
   */
  private static readonly WAVES = (() => {
    const run = VALIDATED_CONTENT.run;
    const scale = MatchRoom.RUN_DURATION_MS / run.durationMs;
    if (scale === 1) {
      return run.waves;
    }
    return run.waves.map((w) => ({ ...w, startAtMs: Math.round(w.startAtMs * scale) }));
  })();
  /** 波次节奏（M3 起由 run 配置驱动，保留 M2 兼容默认值）。 */
  private static readonly WAVE_ENEMY_CAP = [8, 14, 20];
  private static readonly WAVE_SPAWN_INTERVAL_TICKS = [40, 28, 18];

  /**
   * 静态认证（Colyseus 0.17 要求静态方法）：从 options._seatAuth 读取
   * matchmake 路由层注入的座位身份（userId/displayName）。
   * 该字段由服务端在消费座位凭证后写入，客户端无法伪造；
   * 未携带（如 joinOrCreate 快捷流程）时拒绝加入（正式流程必须 REST 建房 + 座位）。
   */
  static override async onAuth(
    _token: string | undefined,
    options: unknown,
    _context: unknown,
  ): Promise<{ userId: string; displayName: string } | undefined> {
    void _context;
    const seatAuth = (options as { _seatAuth?: unknown } | undefined)?._seatAuth as
      { userId?: unknown; displayName?: unknown } | undefined;
    if (
      typeof seatAuth?.userId !== "string" ||
      seatAuth.userId.length === 0 ||
      typeof seatAuth?.displayName !== "string" ||
      seatAuth.displayName.length === 0
    ) {
      return undefined;
    }
    return { userId: seatAuth.userId, displayName: seatAuth.displayName };
  }

  private logic!: LobbyLogic;
  private seatRegistry!: SeatRegistry;
  private world!: WorldSimulation;
  private fixedTimestep!: FixedTimestep;
  private idleTimer: NodeJS.Timeout | null = null;
  private allDisconnectedTimer: NodeJS.Timeout | null = null;
  private allDisconnectedAt = 0;
  private simulationRunning = false;
  private disposed = false;
  /** 一次性命令幂等缓存（commandId → 已处理），防重放（文档 7.1/7.2）。 */
  private processedCommands = new Set<string>();
  /** M2-03 结算已产生标志（重复结算只发一次，文档 8.2/任务卡验收）。 */
  private runEnded = false;
  /** 对局开始时间（Date.now()，结算时长用；全员断线暂停时向后补偿）。 */
  private runStartAt = 0;
  /** M3 地图种子（半随机地图，文档 3.9：每局记录 seed 以复现）。 */
  private seed = Math.floor(Math.random() * 0x7fffffff) + 1;
  /** M3 Boss 是否已出场（每局一次）。 */
  private bossSpawned = false;
  /** M4-01 对局持久化存储（结算写入；默认内存实现）。 */
  private runStore!: RunStore;
  /** M4-01 结算持久化是否已处理完成（含重试）。 */
  private persistenceDone = false;
  /** M4-01 对局开始绝对时间（Date.now()，写 runs.started_at）。 */
  private runStartedAtMs = 0;
  /** M4-02 运行指标（Tick 耗时/结算/房间阶段；缺省 null 不采集）。 */
  private metrics: MetricsRegistry | null = null;

  override onCreate(options: MatchRoomConfig): void {
    // 房间码作为 roomId（REST 建房流程）；joinOrCreate 等无 code 的快捷流程
    // 保留 Colyseus 分配的默认 roomId，避免 roomId 变为 undefined。
    if (options.code) {
      this.roomId = options.code;
    }
    this.seatRegistry = options.seatRegistry;
    this.maxClients = options.maxPlayers ?? 4;
    if (options.privateRoom) {
      void this.setPrivate();
    }
    this.runStore = options.runStore ?? new InMemoryRunStore();
    this.metrics = options.metrics ?? null;
    this.metrics?.recordRoomPhase("LOBBY", 1);

    this.logic = new LobbyLogic({
      code: this.roomId,
      maxPlayers: this.maxClients,
      idleTimeoutMs: options.idleTimeoutMs,
    });

    // 权威世界模拟（M1-06/M2/M3）：服务端唯一事实位置与战斗，20 Tick/s 固定步
    const character =
      getCharacter(VALIDATED_CONTENT.characters[0]!.id) ?? VALIDATED_CONTENT.characters[0]!;
    const weapon = getWeapon(VALIDATED_CONTENT.weapons[0]!.id) ?? VALIDATED_CONTENT.weapons[0]!;
    const enemy = getEnemy(VALIDATED_CONTENT.enemies[0]!.id) ?? VALIDATED_CONTENT.enemies[0]!;
    this.world = createWorldSimulation({
      maxPlayers: this.maxClients,
      seed: this.seed,
      content: {
        character,
        characters: VALIDATED_CONTENT.characters,
        weapon,
        weapons: VALIDATED_CONTENT.weapons,
        enemy,
        enemies: VALIDATED_CONTENT.enemies,
        upgrades: VALIDATED_CONTENT.upgrades,
        affixes: VALIDATED_CONTENT.affixes,
        boss: VALIDATED_CONTENT.boss,
        difficulty: VALIDATED_CONTENT.difficulty,
        rescue: VALIDATED_CONTENT.rescue,
      },
    });
    this.fixedTimestep = createFixedTimestep({ stepMs: 50, maxCatchUpTicks: 5 });

    this.setState(new MatchRoomState());
    this.state.code = this.roomId;
    this.state.phase = "LOBBY";

    this.startIdleTimer();

    this.onMessage("lobby.set_ready", (client, message: { ready?: unknown }) => {
      this.safeRun(client, () => {
        this.logic.setReady(client.sessionId, message.ready === true);
        const player = this.logic.getPlayer(client.sessionId);
        const schema = this.state.players.get(client.sessionId);
        if (player && schema) {
          schema.ready = player.ready;
        }
      });
    });
    this.onMessage("lobby.select_character", (client, message: { characterId?: unknown }) => {
      this.safeRun(client, () => {
        if (typeof message.characterId !== "string") {
          throw new LobbyLogicError("INVALID_REQUEST");
        }
        const character = getCharacter(message.characterId);
        if (!character) {
          throw new LobbyLogicError("INVALID_REQUEST");
        }
        this.logic.selectCharacter(client.sessionId, character.id);

        const lobbyPlayer = this.logic.getPlayer(client.sessionId);
        const schema = this.state.players.get(client.sessionId);
        const worldPlayer = this.world.getPlayer(client.sessionId);
        if (lobbyPlayer && schema) {
          schema.characterId = lobbyPlayer.characterId;
        }
        if (worldPlayer) {
          // Character selection happens before loading, so reset the untouched
          // combat baseline to the selected character's authoritative stats.
          const maxHp = character.base.maxHp * (1 + (character.passive?.maxHpPercent ?? 0) / 100);
          worldPlayer.characterId = character.id;
          worldPlayer.radius = character.base.radius;
          worldPlayer.maxHp = maxHp;
          worldPlayer.hp = maxHp;
          if (schema) {
            schema.maxHp = maxHp;
            schema.hp = maxHp;
            schema.radius = worldPlayer.radius;
            schema.activeCooldownMaxMs = character.active?.cooldownMs ?? 0;
          }
        }
      });
    });
    this.onMessage("lobby.start", (client) => {
      this.safeRun(client, () => {
        this.logic.start(client.sessionId);
        this.transitionTo("LOADING");
      });
    });
    this.onMessage("client.loaded", (client, message: unknown) => {
      this.safeRun(client, () => {
        const parsed = ClientLoadedMessageSchema.safeParse(message);
        if (!parsed.success) {
          throw new LobbyLogicError("INVALID_REQUEST");
        }
        if (parsed.data.contentVersion !== CONTENT_VERSION) {
          client.send("game.error", {
            code: "VERSION_MISMATCH",
            message: errorMessage("VERSION_MISMATCH"),
          });
          return;
        }
        if ((this.logic.currentPhase as string) === "IN_GAME") {
          // A refreshed renderer requests the replay only after its assets are ready.
          this.logic.markLoaded(client.sessionId);
          this.sendGameStarted(client);
          return;
        }
        this.logic.markLoaded(client.sessionId);
        if (this.logic.currentPhase === "IN_GAME") {
          this.transitionTo("IN_GAME");
        }
      });
    });
    // M1-06：高频操作输入（文档 6.2 客户端只上报意图）
    this.onMessage("input.frame", (client, message: unknown) => {
      this.handleInputFrame(client, message);
    });
    // 延迟探测：回显客户端时间戳（客户端据此计算 RTT，文档 7.2 非权威事实）
    this.onMessage("client.ping", (client, message: unknown) => {
      const parsed = ClientPingMessageSchema.safeParse(message);
      if (!parsed.success) {
        return;
      }
      client.send("server.pong", { ts: parsed.data.ts, serverTs: Date.now() });
    });
    // M2-02 升级选择：commandId 幂等，服务端判定选项合法性
    this.onMessage("upgrade.choose", (client, message: unknown) => {
      this.safeRun(client, () => {
        const parsed = UpgradeChooseMessageSchema.safeParse(message);
        if (!parsed.success) {
          throw new LobbyLogicError("INVALID_REQUEST");
        }
        const { commandId, optionId } = parsed.data;
        if (!this.ensureCommandIdempotent(client, commandId)) {
          return; // 重复命令：已处理，忽略
        }
        if (this.world.chooseUpgrade(client.sessionId, optionId)) {
          client.send("game.upgrade_offer", {}); // 触发下一次待选（如有）；无待选时客户端按 Schema 隐藏
        }
      });
    });
    // M3 主动技能（Space，守卫护盾/游侠冲刺）
    this.onMessage("active_skill", (client) => {
      this.safeRun(client, () => {
        if (this.world.triggerActiveSkill(client.sessionId)) {
          client.send("game.fx", {
            fxId: `skill_${client.sessionId}`,
            kind: "active_skill",
            position: { x: 0, y: 0 },
          });
        }
      });
    });
    // M3 交互（E，救援倒地队友）
    this.onMessage("game.interact", (client, message: unknown) => {
      this.safeRun(client, () => {
        const parsed = GameInteractMessageSchema.safeParse(message);
        if (!parsed.success) {
          throw new LobbyLogicError("INVALID_REQUEST");
        }
        const { commandId, targetId } = parsed.data;
        if (!this.ensureCommandIdempotent(client, commandId)) {
          return;
        }
        const healerId = client.sessionId;
        const healer = this.world.getPlayer(healerId);
        // 单人模式自救（文档 3.5）：房间只有 1 名玩家且倒地时按 E 自救
        if (this.world.selfRevive(healerId)) {
          this.broadcast("room.notice", { type: "player_self_revived", playerId: healerId });
          return;
        }
        // targetId 为自身或任意 id：就近救援最近倒地队友
        if (healer && !healer.downed) {
          const downed = [...this.world.players.values()].find(
            (p) => p.downed && p.sessionId !== healerId,
          );
          if (downed) {
            const distance = Math.hypot(
              healer.position.x - downed.position.x,
              healer.position.y - downed.position.y,
            );
            if (distance <= 120) {
              this.world.startRevive(healerId, downed.sessionId);
            }
          }
        }
        // 若 targetId 指向具体倒地玩家（高级用法），也尝试直接救援
        const target = this.world.getPlayer(targetId);
        if (target && target.downed && target.sessionId !== healerId) {
          this.world.startRevive(healerId, target.sessionId);
        } else {
          this.world.cancelRevive(healerId, targetId);
        }
      });
    });
  }

  override onJoin(
    client: Client,
    _options: unknown,
    auth: { userId: string; displayName: string },
  ): void {
    const player = this.logic.join(client.sessionId, auth);
    client.userData = { userId: player.userId, displayName: player.displayName };

    const schema = new PlayerSchema();
    schema.userId = player.userId;
    schema.displayName = player.displayName;
    schema.ready = player.ready;
    this.state.players.set(client.sessionId, schema);
    this.state.hostId = this.logic.hostId ?? "";

    // 权威实体出生在世界中心（文档 3.9 出生区可达）
    const worldPlayer = this.world.addPlayer(client.sessionId);
    schema.characterId = worldPlayer.characterId;
    schema.weaponId = worldPlayer.weaponId;
    schema.hp = worldPlayer.hp;
    schema.maxHp = worldPlayer.maxHp;
    schema.level = worldPlayer.level;
    schema.exp = worldPlayer.exp;
    schema.xpToNext = worldPlayer.xpToNext;
    schema.x = worldPlayer.position.x;
    schema.y = worldPlayer.position.y;
    // M2-02 重连恢复：已拥有升级与待选升级选项（文档 3.7）
    for (const [upgradeId, level] of worldPlayer.upgrades) {
      schema.upgrades.set(upgradeId, level);
    }
    schema.pendingUpgradeOptions = [...(worldPlayer.pendingUpgrade?.options ?? [])];

    this.broadcast("room.notice", {
      type: "player_joined",
      playerId: client.sessionId,
      displayName: player.displayName,
    });
  }

  override onLeave(client: Client): void {
    console.info(`[match] ${client.sessionId} left room ${this.roomId}`);
    // 离开时释放座位，允许同用户重新预订重连
    const seatToken = this.findSeatToken(client);
    if (seatToken) {
      this.seatRegistry.releaseSeat(this.roomId, seatToken);
    }
    this.state.players.delete(client.sessionId);
    this.world.removePlayer(client.sessionId);
    const { empty, newHost } = this.logic.leave(client.sessionId);
    if (newHost) {
      this.state.hostId = newHost;
    }
    this.broadcast("room.notice", {
      type: "player_left",
      playerId: client.sessionId,
    });
    if (empty) {
      this.disconnect();
    } else if (this.logic.currentPhase === "LOADING" && this.logic.allLoaded) {
      // A player closing the page while loading must not strand everyone else.
      this.logic.advanceLoadedPlayers();
      this.transitionTo("IN_GAME");
    }
  }

  /**
   * 非主动断线（文档 3.5 / 任务卡 M1-08）：对局中允许 60 秒内重连；
   * 断线输入归零（角色留在世界原地）；标记 disconnected 并广播；
   * 全员断线时暂停模拟，超时关房。
   *
   * 大厅/加载阶段不保留重连资格：不调用 allowReconnection，框架会在
   * onDrop 之后补调 onLeave，走正常离队清理（删 schema、释放座位）。
   */
  override onDrop(client: Client, _code?: number): void {
    void _code;
    console.info(`[match] ${client.sessionId} dropped from room ${this.roomId}`);
    if (this.logic.currentPhase !== "IN_GAME") {
      return;
    }
    this.allowReconnection(client, MatchRoom.RECONNECT_WINDOW_SECONDS);
    this.world.clearInput(client.sessionId);
    const schema = this.state.players.get(client.sessionId);
    if (schema) {
      schema.connected = false;
    }
    this.broadcast("room.notice", {
      type: "player_disconnected",
      playerId: client.sessionId,
    });
    this.maybePauseForAllDisconnected();
  }

  /** 重连成功：恢复连接标记、恢复模拟并广播（任务卡 M1-08）。 */
  override onReconnect(client: Client): void {
    console.info(`[match] ${client.sessionId} reconnected to room ${this.roomId}`);
    const schema = this.state.players.get(client.sessionId);
    if (schema) {
      schema.connected = true;
    }
    this.resumeSimulationIfNeeded();
    this.broadcast("room.notice", {
      type: "player_reconnected",
      playerId: client.sessionId,
    });
  }

  override onDispose(): void {
    console.info(`[match] room ${this.roomId} disposed`);
    this.disposed = true;
    this.clearIdleTimer();
    this.clearAllDisconnectedTimer();
    this.stopSimulation();
    this.seatRegistry.delete(this.roomId);
    this.logic.close();
    // M4-02 指标：房间销毁时移除当前阶段计数（CLOSED 不计入活动房间）
    if (this.metrics && this.state.phase !== "CLOSED") {
      this.metrics.recordRoomPhase(this.state.phase as keyof RoomPhaseCounts, -1);
    }
  }

  // ---------- 私有 ----------

  private transitionTo(phase: "LOADING" | "IN_GAME" | "SETTLING"): void {
    // M4-02 指标：阶段转换时更新各阶段房间计数
    if (this.metrics) {
      this.metrics.recordRoomPhase(this.state.phase as keyof RoomPhaseCounts, -1);
      this.metrics.recordRoomPhase(phase, 1);
    }
    this.state.phase = phase;
    this.seatRegistry.setPhase(this.roomId, phase);
    if (phase === "IN_GAME") {
      this.runStartAt = Date.now();
      this.startSimulation();
    } else if (phase === "SETTLING") {
      this.stopSimulation();
      this.logic.beginSettling();
    }
    this.broadcast("room.notice", { type: "phase_changed", phase });
  }

  /** 校验并应用一帧客户端输入（协议层拒绝 NaN/Infinity/越界，文档 6.2/11.1）。 */
  private handleInputFrame(client: Client, message: unknown): void {
    if (this.logic.currentPhase !== "IN_GAME") {
      return; // 对局未开始，静默丢弃（不消耗资源）
    }
    const parsed = InputFrameSchema.safeParse(message);
    if (!parsed.success) {
      // 高频输入非法时不逐条回错误（避免刷屏/放大），丢弃即可（文档 6.2 拒绝非法帧）
      return;
    }
    const frame = parsed.data;
    const input: WorldInput = {
      seq: frame.seq,
      moveX: frame.moveX,
      moveY: frame.moveY,
      aimX: frame.aimX,
      aimY: frame.aimY,
      buttons: frame.buttons,
    };
    this.world.applyInput(client.sessionId, input);
  }

  /** 启动固定步模拟循环（20 Tick/s，文档 6.3）。 */
  private startSimulation(announce = true): void {
    if (this.disposed || this.simulationRunning) {
      return;
    }
    this.simulationRunning = true;
    // 记录对局开始绝对时间（M4-01：持久化 runs.started_at）
    if (this.runStartedAtMs === 0) {
      this.runStartedAtMs = Date.now();
    }
    // 对局开始广播：初始参数 + 局长时长（M3-02 客户端倒计时）+ M3 半随机地图障碍（文档 3.9 记录 seed）
    if (announce) {
      this.broadcastGameStarted();
    }
    // Colyseus 的 setSimulationInterval 回调收到真实流逝 deltaTime（ms）；
    // 交给固定步进器做累积与追帧上限（文档 6.3 防事件循环卡顿后无限追帧）。
    this.setSimulationInterval((deltaTimeMs) => {
      this.fixedTimestep.accumulate(deltaTimeMs, () => this.simulationTick());
    }, 50);
  }

  /** Build a replayable start payload; reconnecting clients receive only the remaining duration. */
  private gameStartedPayload(): {
    seed: number;
    serverTickRate: number;
    durationMs: number;
    players: Array<{ playerId: string; characterId: string; colorIndex: number }>;
    bounds: { x: number; y: number; width: number; height: number };
    obstacles: Array<{ id: string; x: number; y: number; width: number; height: number }>;
  } {
    const elapsedMs = this.runStartAt > 0 ? Math.max(0, Date.now() - this.runStartAt) : 0;
    return {
      seed: this.seed,
      serverTickRate: 20,
      durationMs: Math.max(0, MatchRoom.RUN_DURATION_MS - elapsedMs),
      players: [...this.state.players.values()].map((p) => ({
        playerId: p.userId,
        characterId: p.characterId,
        colorIndex: 0,
      })),
      bounds: { ...this.world.bounds },
      obstacles: this.world.mapObstacles.map((ob) => ({
        id: ob.id,
        x: ob.x,
        y: ob.y,
        width: ob.width,
        height: ob.height,
      })),
    };
  }

  private broadcastGameStarted(): void {
    this.broadcast("game.started", this.gameStartedPayload());
  }

  private sendGameStarted(client: Client): void {
    client.send("game.started", this.gameStartedPayload());
  }

  /** 单帧权威模拟：推进移动与战斗，把权威状态同步到 Schema 并广播战斗事件。 */
  private simulationTick(): void {
    if (this.disposed) {
      return;
    }
    // M4-02 指标：记录 Tick 耗时（内存操作，不阻塞；文档 12.1 p95 < 10ms）
    const tickStart = this.metrics ? performance.now() : 0;
    const events = this.world.step();
    this.state.serverTick += 1;

    // M3 波次节奏：按 run 配置推进（文档 3.2 时间线，18 分钟 5 阶段）。
    // 阶段由 elapsedMs 匹配 startAtMs；支持精英与 Boss 出场。
    const elapsedMs = Date.now() - this.runStartAt;
    this.runWaveSpawning(elapsedMs);

    for (const [sessionId, schema] of this.state.players) {
      const player = this.world.getPlayer(sessionId);
      if (!player) {
        continue;
      }
      schema.x = player.position.x;
      schema.y = player.position.y;
      schema.lastProcessedSeq = player.lastProcessedSeq;
      schema.hp = player.hp;
      schema.maxHp = player.maxHp;
      schema.level = player.level;
      schema.exp = player.exp;
      schema.xpToNext = player.xpToNext;
      schema.kills = player.kills;
      schema.radius = player.radius;
      // M3 技能/救援状态同步
      schema.downed = player.downed;
      schema.downCount = player.downCount;
      schema.shieldRemaining = Math.round(player.shieldRemaining);
      schema.activeCooldownMs = Math.round(player.activeCooldownMs);
      schema.activeCooldownMaxMs = getCharacter(player.characterId)?.active?.cooldownMs ?? 0;
      schema.revivesGiven = player.revivesGiven;
      // M2-02 升级状态同步（MapSchema 全量对齐 + 待选选项数组）
      const ownedKeys = new Set(player.upgrades.keys());
      for (const key of [...schema.upgrades.keys()]) {
        if (!ownedKeys.has(key)) {
          schema.upgrades.delete(key);
        }
      }
      for (const [upgradeId, level] of player.upgrades) {
        if (schema.upgrades.get(upgradeId) !== level) {
          schema.upgrades.set(upgradeId, level);
        }
      }
      const pendingOptions = player.pendingUpgrade?.options ?? [];
      const sameOptions =
        pendingOptions.length === schema.pendingUpgradeOptions.length &&
        pendingOptions.every((id, i) => id === schema.pendingUpgradeOptions[i]);
      if (!sameOptions) {
        schema.pendingUpgradeOptions = [...pendingOptions];
      }
    }

    // 同步敌人与投射物（全量对齐：Map 键集合差异做增删）
    this.syncEnemies();
    this.syncProjectiles();

    // 广播战斗事件（文档 7.2 game.combat_event；不承载权威事实，仅表现）
    for (const event of events) {
      this.broadcastCombatEvent(event);
    }

    // M2-03 结算判定：全员倒地（团灭）或到达时长（胜利），幂等只发一次（文档 8.2）
    this.checkRunEnded(elapsedMs);
    // M4-02 指标：上报 Tick 耗时
    if (this.metrics) {
      this.metrics.recordTickMs(performance.now() - tickStart);
    }
  }

  /**
   * M3 波次生成：按 run 配置的阶段（startAtMs/enemyCap/spawnIntervalTicks/enemyTypes/
   * allowElite/allowBoss）推进。敌人数量受局长 maxEnemies 上限约束（任务卡：150）。
   * 生成率按多人难度缩放（敌人生成倍率 = 1 + 0.35*(n-1)，文档 3.6）。
   */
  private runWaveSpawning(elapsedMs: number): void {
    const run = VALIDATED_CONTENT.run;
    const wave =
      [...MatchRoom.WAVES].reverse().find((w) => elapsedMs >= w.startAtMs) ?? MatchRoom.WAVES[0]!;
    // M3-03 阶段同步：当前波次索引（HUD 阶段提示，服务端权威）
    this.state.waveIndex = MatchRoom.WAVES.findIndex((w) => w === wave);
    const n = Math.max(1, this.state.players.size);
    const spawnMul = 1 + VALIDATED_CONTENT.difficulty.enemySpawnPerExtraPlayer * (n - 1);
    const effectiveCap = Math.min(run.maxEnemies, Math.round(wave.enemyCap * spawnMul));

    if (this.state.serverTick % wave.spawnIntervalTicks === 0) {
      // 常规生成（按阶段类型池）
      if (this.world.enemies.size < effectiveCap) {
        const typeId =
          wave.enemyTypes[Math.floor(Math.random() * wave.enemyTypes.length)] ?? "enemy_chaser";
        this.world.spawnEnemyOfType(typeId);
      }
      // 精英：阶段允许时每 20 个生成周期出现一次（附 2 词缀）
      if (wave.allowElite && this.state.serverTick % (wave.spawnIntervalTicks * 20) === 0) {
        const typeId =
          wave.enemyTypes[Math.floor(Math.random() * wave.enemyTypes.length)] ?? "enemy_chaser";
        this.spawnElite(typeId);
      }
    }
    // Boss：阶段允许时出场一次（在 Boss 区），之后保持
    if (wave.allowBoss && !this.bossSpawned) {
      this.bossSpawned = true;
      this.spawnBoss();
    }
  }

  /** 生成精英敌人（2 个词缀，M3）。 */
  private spawnElite(baseTypeId: string): void {
    const affixes = VALIDATED_CONTENT.affixes;
    if (affixes.length === 0) {
      return;
    }
    const picked = [...affixes]
      .sort(() => Math.random() - 0.5)
      .slice(0, Math.min(2, affixes.length))
      .map((a) => a.id);
    this.world.spawnEnemyOfType(baseTypeId, { affixIds: picked });
  }

  /** 生成 Boss（M3：Boss 区出生，近战横扫/弹幕环/召唤；多人生命缩放由 world 内部处理）。 */
  private spawnBoss(): void {
    const boss = VALIDATED_CONTENT.boss;
    if (!boss) {
      return;
    }
    this.world.spawnEnemyOfType(boss.id, {
      position: {
        x: this.world.bounds.x + this.world.bounds.width - 260,
        y: this.world.bounds.y + this.world.bounds.height / 2,
      },
    });
  }

  /** 结算判定（幂等）：全员死亡 → defeat；到时存活 → victory。 */
  private checkRunEnded(elapsedMs: number): void {
    if (this.runEnded || this.disposed || this.logic.currentPhase !== "IN_GAME") {
      return;
    }
    const players = [...this.world.players.values()];
    const alive = players.filter((p) => p.hp > 0);
    const allDead = players.length > 0 && alive.length === 0;
    const timeUp = elapsedMs >= MatchRoom.RUN_DURATION_MS;
    if (!allDead && !timeUp) {
      return;
    }
    this.runEnded = true;
    const outcome = allDead ? "defeat" : "victory";
    const stats: Record<string, number> = {
      durationMs: elapsedMs,
      kills: players.reduce((sum, p) => sum + p.kills, 0),
      damageDealt: players.reduce((sum, p) => sum + p.damageDealt, 0),
      damageTaken: players.reduce((sum, p) => sum + p.damageTaken, 0),
      levels: players.reduce((sum, p) => sum + (p.level - 1), 0),
      // M3-02：团队救援次数（结算页合作统计，文档 4.1）
      revives: players.reduce((sum, p) => sum + p.revivesGiven, 0),
      playersAlive: alive.length,
    };
    // 每个玩家的击杀/伤害/等级摘要
    for (const p of players) {
      stats[`kills_${p.sessionId}`] = p.kills;
      stats[`damage_${p.sessionId}`] = p.damageDealt;
      stats[`level_${p.sessionId}`] = p.level;
    }
    // M3-02：每玩家构筑摘要（结算页展示，文档 4.1）
    const build = players.map((p) => ({
      playerId: p.sessionId,
      displayName: this.state.players.get(p.sessionId)?.displayName ?? "玩家",
      characterId: p.characterId,
      weaponId: p.weaponId,
      upgrades: Object.fromEntries(p.upgrades),
    }));
    this.broadcast("run.ended", { outcome, durationMs: elapsedMs, stats, build });
    this.transitionTo("SETTLING");
    console.info(
      `[match] room ${this.roomId} run ended: ${outcome} after ${Math.round(elapsedMs / 1000)}s`,
    );
    // M4-01 持久化：异步写入（不阻塞 Tick）；失败保留待重试（文档 8.2）
    void this.persistRunResult(outcome === "victory" ? "VICTORY" : "DEFEAT", elapsedMs);
  }

  /** 结算持久化：写入 runs/run_players/reward_grants（文档 8.1/8.2，幂等）。 */
  private async persistRunResult(outcome: "VICTORY" | "DEFEAT", elapsedMs: number): Promise<void> {
    if (this.persistenceDone || this.disposed) {
      return;
    }
    const userIdBySession = new Map<string, string>();
    for (const c of this.clients) {
      const userData = c.userData as { userId?: string } | undefined;
      if (userData?.userId) {
        userIdBySession.set(c.sessionId, userData.userId);
      }
    }
    const worldPlayers = [...this.world.players.values()];
    try {
      const result = await this.runStore.persistRun({
        runId: this.roomId,
        seed: this.seed,
        difficulty: "normal",
        outcome,
        buildVersion: "v0.2.0-m4",
        contentVersion: VALIDATED_CONTENT.contentVersion,
        startedAt: new Date(this.runStartedAtMs || Date.now()),
        endedAt: new Date(Date.now()),
        players: worldPlayers.map((p) => ({
          userId: userIdBySession.get(p.sessionId) ?? p.sessionId,
          characterId: p.characterId,
          stats: {
            kills: p.kills,
            damageDealt: p.damageDealt,
            damageTaken: p.damageTaken,
            level: p.level,
            downCount: p.downCount,
            revivesGiven: p.revivesGiven,
          },
          rewards: { currency: outcome === "VICTORY" ? 10 : 2 },
        })),
      });
      if (!result.created) {
        console.info(`[match] room ${this.roomId} settlement idempotent (already persisted)`);
      } else {
        console.info(`[match] room ${this.roomId} settlement persisted`);
      }
      this.persistenceDone = true;
      this.metrics?.recordSettlement(true);
    } catch (err) {
      // 数据库失败：房间保留待重试状态，客户端显示"结算处理中"（文档 8.2）
      console.error(`[match] room ${this.roomId} settlement persistence failed, will retry`, err);
      this.metrics?.recordSettlement(false);
      try {
        await this.runStore.markRunFailed(this.roomId, String(err));
      } catch (markErr) {
        console.error(`[match] room ${this.roomId} markRunFailed failed`, markErr);
      }
      // 重试一次（幂等保证不会重复发奖）
      setTimeout(() => {
        void this.persistRunResult(outcome, elapsedMs);
      }, 2000);
    }
  }

  /** 把世界敌人同步到 Schema（新增/更新/移除）。 */
  private syncEnemies(): void {
    const worldIds = new Set(this.world.enemies.keys());
    for (const id of [...this.state.enemies.keys()]) {
      if (!worldIds.has(id)) {
        this.state.enemies.delete(id);
      }
    }
    for (const enemy of this.world.enemies.values()) {
      let schema = this.state.enemies.get(enemy.id);
      if (!schema) {
        schema = new EnemySchema();
        schema.id = enemy.id;
        schema.typeId = enemy.typeId;
        this.state.enemies.set(enemy.id, schema);
      }
      schema.x = enemy.position.x;
      schema.y = enemy.position.y;
      schema.hp = enemy.hp;
      schema.maxHp = enemy.maxHp;
      schema.radius = enemy.radius;
      schema.behaviorType = enemy.behaviorType;
      schema.affixIds = [...enemy.affixIds];
      schema.aiState = enemy.aiState;
    }
  }

  /** 把世界投射物同步到 Schema（新增/移除）。 */
  private syncProjectiles(): void {
    const worldIds = new Set(this.world.projectiles.keys());
    for (const id of [...this.state.projectiles.keys()]) {
      if (!worldIds.has(id)) {
        this.state.projectiles.delete(id);
      }
    }
    for (const projectile of this.world.projectiles.values()) {
      let schema = this.state.projectiles.get(projectile.id);
      if (!schema) {
        schema = new ProjectileSchema();
        schema.id = projectile.id;
        schema.ownerId = projectile.ownerId;
        schema.ownerType = projectile.ownerType;
        schema.weaponId = projectile.weaponId;
        this.state.projectiles.set(projectile.id, schema);
      }
      schema.x = projectile.position.x;
      schema.y = projectile.position.y;
      schema.radius = projectile.radius;
    }
  }

  /** 广播一条战斗事件（eventId 保证客户端幂等表现）。 */
  private broadcastCombatEvent(event: CombatEvent): void {
    // 升级事件不通过 combat_event 通道（文档 7.2：upgrade_offer 单发给该玩家）
    if (event.kind === "upgrade_offer") {
      const client = this.clients.find((c) => c.sessionId === event.targetId);
      client?.send("game.upgrade_offer", {});
      return;
    }
    if (event.kind === "upgrade_chosen") {
      // 选择结果由 Schema 的 upgrades/pendingUpgradeOptions 同步，无需单独广播
      return;
    }
    if (event.kind === "active_skill") {
      // 主动技能由 Schema 的 cooldown/shield 同步，无需单独广播
      return;
    }
    let type: "hit" | "kill" | "down" | "revive" | "player_hit";
    let actorId = "";
    let targetId = "";
    let x = 0;
    let y = 0;
    switch (event.kind) {
      case "shot":
        // 开火动画等表现可复用 hit 通道，但类型语义不同：直接跳过（客户端按投射物渲染）
        return;
      case "hit":
        type = "hit";
        actorId = event.actorId;
        targetId = event.targetId;
        x = event.position.x;
        y = event.position.y;
        break;
      case "kill":
        type = "kill";
        actorId = event.actorId;
        targetId = event.targetId;
        x = event.position.x;
        y = event.position.y;
        break;
      case "player_hit":
        type = "player_hit";
        targetId = event.targetId;
        x = event.position.x;
        y = event.position.y;
        break;
      case "down":
        type = "down";
        targetId = event.targetId;
        x = event.position.x;
        y = event.position.y;
        break;
      case "revive":
        type = "revive";
        actorId = event.healerId;
        targetId = event.targetId;
        x = event.position.x;
        y = event.position.y;
        break;
      case "level_up":
        // 升级由 Schema 的 level/exp 同步，不单独广播战斗事件
        return;
    }
    this.broadcast("game.combat_event", {
      eventId: `${this.state.serverTick}:${actorId}:${targetId}:${type}`,
      type,
      actorId: actorId || undefined,
      targetId: targetId || undefined,
      position: { x, y },
      damage: event.kind === "hit" || event.kind === "player_hit" ? event.damage : undefined,
    });
  }

  private stopSimulation(): void {
    if (!this.simulationRunning) {
      return;
    }
    this.simulationRunning = false;
    // 传入空回调清除 interval（Colyseus 内部 clearInterval）
    this.setSimulationInterval(undefined);
  }

  /** 全员断线时暂停模拟并启动宽限期定时器（任务卡 M1-08）。 */
  private maybePauseForAllDisconnected(): void {
    const hasPlayers = this.state.players.size > 0;
    const allOffline = hasPlayers && [...this.state.players.values()].every((p) => !p.connected);
    if (!allOffline || this.allDisconnectedTimer) {
      return;
    }
    this.stopSimulation();
    this.allDisconnectedAt = Date.now();
    this.allDisconnectedTimer = setTimeout(() => {
      console.info(`[match] room ${this.roomId} all players disconnected, closing`);
      this.disconnect();
    }, MatchRoom.ALL_DISCONNECTED_TIMEOUT_MS);
    this.allDisconnectedTimer.unref?.();
  }

  /** 有玩家重连后：取消宽限期定时器并恢复模拟（任务卡 M1-08）。 */
  private resumeSimulationIfNeeded(): void {
    if (this.allDisconnectedAt > 0) {
      this.runStartAt += Math.max(0, Date.now() - this.allDisconnectedAt);
      this.allDisconnectedAt = 0;
    }
    this.clearAllDisconnectedTimer();
    if (this.logic.currentPhase === "IN_GAME" && !this.disposed && !this.simulationRunning) {
      this.startSimulation(false);
    }
  }

  private clearAllDisconnectedTimer(): void {
    if (this.allDisconnectedTimer) {
      clearTimeout(this.allDisconnectedTimer);
      this.allDisconnectedTimer = null;
    }
  }

  /** 命令幂等：commandId 已处理过返回 false（重放忽略），否则记录并返回 true。 */
  private ensureCommandIdempotent(client: Client, commandId: string): boolean {
    const key = `${client.sessionId}:${commandId}`;
    if (this.processedCommands.has(key)) {
      return false;
    }
    this.processedCommands.add(key);
    // 限制缓存大小，防止无限增长（简单 FIFO 截断）
    if (this.processedCommands.size > 256) {
      const first = this.processedCommands.values().next().value;
      if (first !== undefined) {
        this.processedCommands.delete(first);
      }
    }
    return true;
  }

  private safeRun(client: Client, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      if (err instanceof LobbyLogicError) {
        // `NOT_HOST` is an internal authorization detail, not a public protocol
        // code. Collapse it to the stable invalid-request branch at the wire.
        const code: ErrorCode = isErrorCode(err.code) ? err.code : "INVALID_REQUEST";
        client.send("game.error", { code, message: errorMessage(code) });
      } else {
        console.error("[match] handler error", err);
      }
    }
  }

  private startIdleTimer(): void {
    const interval = Math.min(this.logic.idleTimeoutMs, 10_000);
    this.idleTimer = setInterval(() => {
      if (this.logic.isIdle()) {
        console.info(`[match] room ${this.roomId} idle timeout, closing`);
        this.disconnect();
      }
    }, interval);
    this.idleTimer.unref?.();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private findSeatToken(client: Client): string | undefined {
    const registration = this.seatRegistry.getRoom(this.roomId);
    return registration?.seats.find((seat) => seat.userId === client.userData?.userId && seat.used)
      ?.token;
  }
}
