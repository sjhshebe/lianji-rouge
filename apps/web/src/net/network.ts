/**
 * 网络层客户端（文档 5.4：网络层是唯一连接入口，由 React 持有）。
 *
 * 职责：
 * - 通过 Colyseus 客户端 SDK 加入房间（joinById + 座位凭证）；
 * - 监听 Schema 状态变化，转换为权威快照事件（含接收时间戳，供插值）；
 * - 转发场景输入帧（input.frame）；
 * - 断线自动退避重连（任务卡 M1-08：0.5/1/2/4/5s + 抖动，60 秒宽限期）；
 * - 重连令牌存 sessionStorage（不进 URL/日志），页面刷新后可用 tryReconnect 恢复。
 *
 * Phaser 场景不直接发 HTTP；React 不逐帧保存世界状态（只转发快照）。
 */

import { Client, type Room } from "colyseus.js";
import type { EventBridge } from "../bridge/event-bridge.js";
import { nextBackoffDelay } from "./reconnect-backoff.js";
import {
  clearReconnectState,
  loadReconnectState,
  saveReconnectState,
} from "./reconnect-storage.js";

export interface NetworkClientOptions {
  bridge: EventBridge;
  /** 服务端 HTTP 地址（默认同源 3000，dev 时由 Vite 代理或显式指定）。 */
  endpoint?: string;
}

export interface NetworkClient {
  /** 加入房间（正式流程：房间码 + 座位凭证）。 */
  join(code: string, seatToken: string): Promise<void>;
  /** 创建并加入单人权威房间。返回服务端分配的房间码（Colyseus roomId）。 */
  joinSolo(displayName?: string): Promise<string>;
  /** 用 sessionStorage 中的令牌重连（页面刷新/重进后调用）。成功返回 true。 */
  tryReconnect(code: string): Promise<boolean>;
  /** 发送输入帧。 */
  sendInput(frame: {
    seq: number;
    moveX: number;
    moveY: number;
    aimX: number;
    aimY: number;
    buttons: number;
  }): void;
  /** 大厅流程：准备。 */
  setReady(ready: boolean): void;
  /** 大厅流程：选择角色。 */
  selectCharacter(characterId: string): void;
  /** M2-02：选择升级（commandId 幂等）。 */
  chooseUpgrade(commandId: string, optionId: string): void;
  /** M3：触发主动技能（Space）。 */
  triggerActiveSkill(): void;
  /** M3：交互（E，救援/取消救援）。 */
  interact(targetId: string): void;
  /** 大厅流程：房主开始。 */
  startGame(): void;
  /** 资源加载完成。 */
  sendLoaded(contentVersion: number): void;
  /** 断开连接。 */
  leave(): void;
  readonly sessionId: string | null;
}

/** 断线重连宽限期（毫秒），与服务端 allowReconnection(60s) 对齐。 */
const RECONNECT_WINDOW_MS = 60_000;

/** 延迟探测间隔（毫秒）：定期发 ping 计算 RTT。 */
const PING_INTERVAL_MS = 2000;

/** 无效延迟阈值（毫秒）：超过视为异常丢弃。 */
const MAX_VALID_LATENCY_MS = 10_000;

export function createNetworkClient(options: NetworkClientOptions): NetworkClient {
  const {
    bridge,
    endpoint = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000",
  } = options;
  let client: Client | null = null;
  let room: Room | null = null;
  let sessionId: string | null = null;
  let manualLeave = false;
  let reconnecting = false;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectDeadline = 0;
  let currentRoomCode = "";
  let currentUserId = "";
  // 延迟探测状态
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let pendingPingTs: number | null = null;

  const persistReconnectState = (): void => {
    const token = room?.reconnectionToken;
    if (!token || !currentRoomCode) {
      return;
    }
    saveReconnectState({
      roomCode: currentRoomCode,
      userId: currentUserId,
      reconnectionToken: token,
    });
  };

  const subscribeRoom = (r: Room): void => {
    const emitState = (state: typeof r.state): void => {
      // Colyseus exposes a truthy reflected Schema before the first ROOM_STATE arrives.
      // Ignore that empty shell until collection fields have been initialized.
      if (!state?.players || typeof state.players.get !== "function") {
        return;
      }
      // 提取本人 userId（重连状态与日志用）
      const me = state.players.get(r.sessionId);
      if (me && typeof me.userId === "string" && me.userId !== currentUserId) {
        currentUserId = me.userId;
        persistReconnectState();
      }
      const players: Array<{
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
      }> = [];
      state.players.forEach(
        (
          player: {
            userId: string;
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
            upgrades?: { forEach(cb: (level: number, id: string) => void): void };
            pendingUpgradeOptions?: Array<string>;
            downed?: boolean;
            downCount?: number;
            shieldRemaining?: number;
            activeCooldownMs?: number;
            activeCooldownMaxMs?: number;
            revivesGiven?: number;
            invincibleMs?: number;
            radius?: number;
          },
          key: string,
        ) => {
          const upgrades: Record<string, number> = {};
          player.upgrades?.forEach((level: number, id: string) => {
            upgrades[id] = level;
          });
          players.push({
            sessionId: key,
            displayName: player.displayName ?? "玩家",
            characterId: player.characterId ?? "ranger",
            weaponId: player.weaponId ?? "weapon_crossbow",
            connected: player.connected ?? true,
            x: player.x,
            y: player.y,
            lastProcessedSeq: player.lastProcessedSeq,
            hp: player.hp,
            maxHp: player.maxHp,
            level: player.level,
            exp: player.exp,
            xpToNext: player.xpToNext,
            kills: player.kills,
            upgrades,
            pendingUpgradeOptions: [...(player.pendingUpgradeOptions ?? [])],
            downed: player.downed ?? false,
            downCount: player.downCount ?? 0,
            shieldRemaining: player.shieldRemaining ?? 0,
            activeCooldownMs: player.activeCooldownMs ?? 0,
            activeCooldownMaxMs: player.activeCooldownMaxMs ?? 0,
            revivesGiven: player.revivesGiven ?? 0,
            invincibleMs: player.invincibleMs ?? 0,
            radius: player.radius ?? 16,
          });
        },
      );
      bridge.emit("net:lobby_state", {
        code:
          typeof state.code === "string" && state.code.length > 0 ? state.code : currentRoomCode,
        phase:
          state.phase === "LOADING" ||
          state.phase === "IN_GAME" ||
          state.phase === "SETTLING" ||
          state.phase === "CLOSED"
            ? state.phase
            : "LOBBY",
        hostId: typeof state.hostId === "string" ? state.hostId : "",
        localSessionId: r.sessionId,
        players: players.map((player) => ({
          sessionId: player.sessionId,
          displayName: player.displayName,
          ready: state.players.get(player.sessionId)?.ready ?? false,
          connected: player.connected,
          characterId: player.characterId,
        })),
      });
      const enemies: Array<{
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
      }> = [];
      state.enemies?.forEach(
        (
          e: {
            typeId: string;
            x: number;
            y: number;
            hp: number;
            maxHp: number;
            radius: number;
            behaviorType?: string;
            affixIds?: Array<string>;
            aiState?: string;
          },
          key: string,
        ) => {
          enemies.push({
            id: key,
            typeId: e.typeId,
            x: e.x,
            y: e.y,
            hp: e.hp,
            maxHp: e.maxHp,
            radius: e.radius,
            behaviorType: e.behaviorType ?? "chaser",
            affixIds: [...(e.affixIds ?? [])],
            aiState: e.aiState ?? "",
          });
        },
      );
      const projectiles: Array<{
        id: string;
        ownerId: string;
        ownerType: string;
        weaponId: string;
        x: number;
        y: number;
        radius: number;
      }> = [];
      state.projectiles?.forEach(
        (
          p: {
            ownerId: string;
            ownerType?: string;
            weaponId?: string;
            x: number;
            y: number;
            radius: number;
          },
          key: string,
        ) => {
          projectiles.push({
            id: key,
            ownerId: p.ownerId,
            ownerType: p.ownerType ?? "player",
            weaponId: p.weaponId ?? "weapon_crossbow",
            x: p.x,
            y: p.y,
            radius: p.radius,
          });
        },
      );
      bridge.emit("net:snapshot", { receivedAt: Date.now(), players, enemies, projectiles });
      // M3-03 阶段同步（服务端权威，HUD 阶段提示）
      if (typeof (state as { waveIndex?: unknown }).waveIndex === "number") {
        bridge.emit("net:phase", { index: (state as { waveIndex: number }).waveIndex });
      }
    };
    r.onStateChange(emitState);
    // The initial Schema can already be available when join/create resolves. Emitting it
    // here prevents the room lobby from waiting forever for a later patch.
    if (r.state?.players && typeof r.state.players.get === "function") {
      emitState(r.state);
    }

    // 延迟探测（server.pong）：用客户端时间戳计算 RTT
    r.onMessage("server.pong", (message: unknown) => {
      if (typeof message !== "object" || message === null) {
        return;
      }
      const { ts } = message as { ts?: unknown };
      if (typeof ts !== "number" || !Number.isFinite(ts) || pendingPingTs === null) {
        return;
      }
      const latencyMs = Date.now() - ts;
      pendingPingTs = null;
      if (latencyMs >= 0 && latencyMs <= MAX_VALID_LATENCY_MS) {
        bridge.emit("net:latency", { latencyMs });
      }
    });

    // M2-02 升级通知：客户端收到后从下一帧 Schema 快照读取 pendingUpgradeOptions
    r.onMessage("game.upgrade_offer", () => {
      bridge.emit("net:upgrade_offer", {});
    });

    // Stable server error codes drive localized UI. The natural-language message is
    // retained only as a fallback for codes introduced by a newer server.
    r.onMessage("game.error", (message: unknown) => {
      if (typeof message !== "object" || message === null) {
        return;
      }
      const { code, message: detail } = message as { code?: unknown; message?: unknown };
      if (typeof code === "string") {
        bridge.emit("net:command_error", {
          code,
          message: typeof detail === "string" ? detail : "",
        });
      }
    });

    // M3 对局开始：接收半随机地图障碍（种子驱动，客户端渲染）+ 局长时长（M3-02 倒计时）
    r.onMessage("game.started", (message: unknown) => {
      if (typeof message !== "object" || message === null) {
        return;
      }
      const { obstacles, bounds, durationMs, serverTickRate } = message as {
        obstacles?: Array<{ id: string; x: number; y: number; width: number; height: number }>;
        bounds?: { x?: unknown; y?: unknown; width?: unknown; height?: unknown };
        durationMs?: unknown;
        serverTickRate?: unknown;
      };
      if (Array.isArray(obstacles)) {
        const validBounds =
          bounds &&
          typeof bounds.x === "number" &&
          Number.isFinite(bounds.x) &&
          typeof bounds.y === "number" &&
          Number.isFinite(bounds.y) &&
          typeof bounds.width === "number" &&
          Number.isFinite(bounds.width) &&
          bounds.width > 0 &&
          typeof bounds.height === "number" &&
          Number.isFinite(bounds.height) &&
          bounds.height > 0
            ? {
                x: bounds.x,
                y: bounds.y,
                width: bounds.width,
                height: bounds.height,
              }
            : undefined;
        bridge.emit(
          "game:map_loaded",
          validBounds ? { obstacles, bounds: validBounds } : { obstacles },
        );
      }
      if (
        typeof durationMs === "number" &&
        Number.isFinite(durationMs) &&
        durationMs > 0 &&
        typeof serverTickRate === "number"
      ) {
        bridge.emit("net:run_started", { durationMs, serverTickRate });
      }
    });

    // M3-02 game-feel：战斗表现事件（伤害数字/屏幕震动/危险预警；非权威事实，仅表现）
    r.onMessage("game.combat_event", (message: unknown) => {
      if (typeof message !== "object" || message === null) {
        return;
      }
      const { eventId, type, actorId, targetId, position, damage } = message as {
        eventId?: unknown;
        type?: unknown;
        actorId?: unknown;
        targetId?: unknown;
        position?: unknown;
        damage?: unknown;
      };
      const isEventType =
        type === "hit" ||
        type === "kill" ||
        type === "down" ||
        type === "revive" ||
        type === "player_hit";
      // 表现事件必须有合法位置（无位置的事件无意义且会造成错位反馈）
      const hasValidPosition =
        typeof position === "object" &&
        position !== null &&
        typeof (position as { x?: unknown }).x === "number" &&
        Number.isFinite((position as { x: number }).x) &&
        typeof (position as { y?: unknown }).y === "number" &&
        Number.isFinite((position as { y: number }).y);
      if (typeof eventId === "string" && isEventType && hasValidPosition) {
        bridge.emit("net:combat_event", {
          eventId,
          type,
          actorId: typeof actorId === "string" ? actorId : undefined,
          targetId: typeof targetId === "string" ? targetId : undefined,
          position: position as { x: number; y: number },
          damage: typeof damage === "number" && Number.isFinite(damage) ? damage : undefined,
        });
      }
    });

    // M2-03 临时结算（run.ended 由服务端判定，幂等只发一次；M3-02 增加救援统计与构筑）
    r.onMessage("run.ended", (message: unknown) => {
      if (typeof message !== "object" || message === null) {
        return;
      }
      const { outcome, durationMs, stats, build } = message as {
        outcome?: unknown;
        durationMs?: unknown;
        stats?: unknown;
        build?: unknown;
      };
      if (
        (outcome === "victory" || outcome === "defeat" || outcome === "abandoned") &&
        typeof durationMs === "number" &&
        typeof stats === "object" &&
        stats !== null
      ) {
        bridge.emit("net:run_ended", {
          outcome,
          durationMs,
          stats: stats as Record<string, number>,
          build: Array.isArray(build) ? (build as never) : undefined,
        });
      }
    });

    r.onError(() => {
      if (!manualLeave) {
        scheduleReconnect();
      }
    });

    r.onLeave(() => {
      if (!manualLeave) {
        scheduleReconnect();
      }
    });
  };

  /** 开始周期性延迟探测（连接成功后启动）。 */
  const startPingLoop = (): void => {
    stopPingLoop();
    const sendPing = (): void => {
      if (!room) {
        return;
      }
      pendingPingTs = Date.now();
      room.send("client.ping", { ts: pendingPingTs });
    };
    sendPing();
    pingTimer = setInterval(sendPing, PING_INTERVAL_MS);
  };

  /** 停止延迟探测并清除待处理 ping。 */
  const stopPingLoop = (): void => {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    pendingPingTs = null;
  };

  const clearReconnectTimer = (): void => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const resetReconnect = (): void => {
    clearReconnectTimer();
    reconnecting = false;
    reconnectAttempt = 0;
    reconnectDeadline = 0;
  };

  const giveUpReconnect = (reason: string): void => {
    reconnecting = false;
    clearReconnectTimer();
    stopPingLoop();
    clearReconnectState();
    bridge.emit("net:disconnected", { reason: `重连失败：${reason}` });
  };

  const scheduleReconnect = (): void => {
    if (manualLeave || reconnecting || !currentRoomCode) {
      return;
    }
    const token = room?.reconnectionToken;
    if (!token || !client) {
      return;
    }
    reconnecting = true;
    reconnectAttempt = 0;
    reconnectDeadline = Date.now() + RECONNECT_WINDOW_MS;
    scheduleNextAttempt();
  };

  const scheduleNextAttempt = (): void => {
    if (!reconnecting) {
      return;
    }
    if (Date.now() >= reconnectDeadline) {
      giveUpReconnect("超过 60 秒宽限期");
      return;
    }
    const delay = nextBackoffDelay(reconnectAttempt);
    bridge.emit("net:reconnecting", { attempt: reconnectAttempt });
    reconnectTimer = setTimeout(() => {
      void attemptReconnect();
    }, delay);
  };

  const attemptReconnect = async (): Promise<void> => {
    if (!reconnecting || !client) {
      return;
    }
    const token = room?.reconnectionToken;
    if (!token) {
      giveUpReconnect("缺少重连令牌");
      return;
    }
    try {
      const r = await client.reconnect(token);
      room = r;
      sessionId = r.sessionId;
      reconnecting = false;
      reconnectAttempt = 0;
      clearReconnectTimer();
      subscribeRoom(r);
      // 重连成功后 SDK 已自动轮换 r.reconnectionToken，持久化新令牌（防旧令牌重放）
      persistReconnectState();
      startPingLoop();
      bridge.emit("net:reconnected", { sessionId: r.sessionId });
    } catch {
      reconnectAttempt += 1;
      scheduleNextAttempt();
    }
  };

  const join = async (code: string, seatToken: string): Promise<void> => {
    resetReconnect();
    manualLeave = false;
    currentRoomCode = code.toUpperCase();
    const c = new Client(endpoint);
    client = c;
    const r = await c.joinById(currentRoomCode, { seatToken });
    room = r;
    sessionId = r.sessionId;
    subscribeRoom(r);
    persistReconnectState();
    startPingLoop();
    bridge.emit("net:connected", { sessionId: r.sessionId });
  };

  const joinSolo = async (displayName?: string): Promise<string> => {
    resetReconnect();
    manualLeave = false;
    const c = new Client(endpoint);
    client = c;
    const r = await c.create("lobby", {
      solo: true,
      ...(displayName?.trim() ? { displayName: displayName.trim().slice(0, 20) } : {}),
    });
    room = r;
    sessionId = r.sessionId;
    // 快捷房间没有公开邀请码，roomId 是稳定的重连匹配键。
    currentRoomCode = r.roomId;
    currentUserId = "";
    subscribeRoom(r);
    persistReconnectState();
    startPingLoop();
    bridge.emit("net:connected", { sessionId: r.sessionId });
    return r.roomId;
  };

  const tryReconnect = async (code: string): Promise<boolean> => {
    resetReconnect();
    manualLeave = false;
    const stored = loadReconnectState();
    if (!stored || stored.roomCode.toUpperCase() !== code.toUpperCase()) {
      return false;
    }
    try {
      const c = new Client(endpoint);
      client = c;
      const r = await c.reconnect(stored.reconnectionToken);
      room = r;
      sessionId = r.sessionId;
      currentRoomCode = stored.roomCode;
      currentUserId = stored.userId;
      subscribeRoom(r);
      persistReconnectState();
      startPingLoop();
      bridge.emit("net:connected", { sessionId: r.sessionId });
      return true;
    } catch (err) {
      // 静默失败：由调用方（GamePage）决定回退到座位加入或离线模式
      console.error("[net] reconnect failed", err);
      clearReconnectState();
      return false;
    }
  };

  const sendInput = (frame: {
    seq: number;
    moveX: number;
    moveY: number;
    aimX: number;
    aimY: number;
    buttons: number;
  }): void => {
    room?.send("input.frame", frame);
  };

  const setReady = (ready: boolean): void => {
    room?.send("lobby.set_ready", { ready });
  };

  const selectCharacter = (characterId: string): void => {
    room?.send("lobby.select_character", { characterId });
  };

  const chooseUpgrade = (commandId: string, optionId: string): void => {
    room?.send("upgrade.choose", { commandId, optionId });
  };

  const triggerActiveSkill = (): void => {
    room?.send("active_skill");
  };

  const interact = (targetId: string): void => {
    room?.send("game.interact", { commandId: `interact_${Date.now()}`, targetId });
  };

  const startGame = (): void => {
    room?.send("lobby.start");
  };

  const sendLoaded = (contentVersion: number): void => {
    room?.send("client.loaded", { contentVersion });
  };

  const leave = (): void => {
    manualLeave = true;
    resetReconnect();
    stopPingLoop();
    // 注意：不清除 sessionStorage 令牌——页面刷新（unload）也会走到这里，
    // 需保留令牌供刷新后 tryReconnect 恢复（任务卡 M1-08 验收）。
    room?.leave();
    room = null;
    client = null;
    sessionId = null;
  };

  return {
    join,
    joinSolo,
    tryReconnect,
    sendInput,
    setReady,
    selectCharacter,
    chooseUpgrade,
    triggerActiveSkill,
    interact,
    startGame,
    sendLoaded,
    leave,
    get sessionId() {
      return sessionId;
    },
  };
}
