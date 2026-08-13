/**
 * 网络层重连逻辑（任务卡 M1-08）。
 *
 * 通过 mock colyseus.js 验证：
 * - join 成功保存重连令牌（sessionStorage，不进 URL）；
 * - 断线触发退避重连并广播 net:reconnecting；
 * - 重连成功后轮换令牌并广播 net:reconnected；
 * - 重连失败退避递增，超过 60 秒宽限期放弃并清令牌；
 * - tryReconnect 按房间码匹配令牌，成功/失败语义正确。
 */

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventBridge } from "../bridge/event-bridge.js";
import { loadReconnectState, saveReconnectState } from "./reconnect-storage.js";
import { createNetworkClient } from "./network.js";

const h = vi.hoisted(() => {
  const fake = {
    create: vi.fn(),
    joinById: vi.fn(),
    reconnect: vi.fn(),
  };
  class FakeRoom {
    roomId = "ABC123";
    sessionId = "sess-1";
    reconnectionToken = "CODE:tok-1";
    state: unknown = {};
    private stateCb: ((s: unknown) => void) | null = null;
    private errorCb: (() => void) | null = null;
    private leaveCb: (() => void) | null = null;
    private messageCbs = new Map<string, (message: unknown) => void>();
    sent: Array<{ type: string; payload?: unknown }> = [];
    onStateChange(cb: (s: unknown) => void): void {
      this.stateCb = cb;
    }
    onError(cb: () => void): void {
      this.errorCb = cb;
    }
    onLeave(cb: () => void): void {
      this.leaveCb = cb;
    }
    onMessage(type: string, cb: (message: unknown) => void): void {
      this.messageCbs.set(type, cb);
    }
    send(type: string, payload?: unknown): void {
      this.sent.push({ type, payload });
    }
    leave(): void {}
    triggerLeave(): void {
      this.leaveCb?.();
    }
    triggerError(): void {
      this.errorCb?.();
    }
    triggerState(state: unknown): void {
      this.stateCb?.(state);
    }
    triggerMessage(message: unknown): void {
      // 触发所有已注册消息回调（测试按类型筛选使用）
      for (const cb of this.messageCbs.values()) {
        cb(message);
      }
    }
    triggerMessageByType(type: string, message: unknown): void {
      this.messageCbs.get(type)?.(message);
    }
  }
  class FakeClient {
    constructor(_endpoint: string) {
      void _endpoint;
    }
    create(name: string, opts: unknown): unknown {
      return fake.create(name, opts);
    }
    joinById(code: string, opts: unknown): unknown {
      return fake.joinById(code, opts);
    }
    reconnect(token: string): unknown {
      return fake.reconnect(token);
    }
  }
  return { fake, FakeRoom, FakeClient };
});

vi.mock("colyseus.js", () => ({ Client: h.FakeClient }));

describe("网络层重连（M1-08）", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    h.fake.create.mockReset();
    h.fake.joinById.mockReset();
    h.fake.reconnect.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("join 成功保存重连令牌并广播 connected", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const connected = vi.fn();
    bridge.on("net:connected", connected);

    const net = createNetworkClient({ bridge });
    await net.join("abc123", "seat-token");

    expect(h.fake.joinById).toHaveBeenCalledWith("ABC123", { seatToken: "seat-token" });
    expect(connected).toHaveBeenCalledWith({ sessionId: "sess-1" });
    expect(loadReconnectState()).toEqual({
      roomCode: "ABC123",
      userId: "",
      reconnectionToken: "CODE:tok-1",
    });
  });

  it("join 在首个 ROOM_STATE 到达前不会读取空 reflected Schema", async () => {
    const room = new h.FakeRoom();
    room.state = {};
    h.fake.joinById.mockResolvedValue(room);

    const net = createNetworkClient({ bridge: new EventBridge() });

    await expect(net.join("ABC123", "seat-token")).resolves.toBeUndefined();
  });

  it("joinSolo 用 create(lobby, solo=true)，以 roomId 保存重连状态且不自动准备/开始", async () => {
    const room = new h.FakeRoom();
    room.roomId = "solo-room-1";
    room.reconnectionToken = "solo-room-1:tok-1";
    h.fake.create.mockResolvedValue(room);
    const bridge = new EventBridge();
    const connected = vi.fn();
    bridge.on("net:connected", connected);

    const net = createNetworkClient({ bridge });
    await expect(net.joinSolo("独行者")).resolves.toBe("solo-room-1");

    expect(h.fake.create).toHaveBeenCalledWith("lobby", { solo: true, displayName: "独行者" });
    expect(connected).toHaveBeenCalledWith({ sessionId: "sess-1" });
    expect(loadReconnectState()).toEqual({
      roomCode: "solo-room-1",
      userId: "",
      reconnectionToken: "solo-room-1:tok-1",
    });
    expect(room.sent.some((message) => message.type === "lobby.set_ready")).toBe(false);
    expect(room.sent.some((message) => message.type === "lobby.start")).toBe(false);
  });

  it("joinSolo 保存的 roomId 可用于刷新后 tryReconnect", async () => {
    const room = new h.FakeRoom();
    room.roomId = "solo-room-1";
    room.reconnectionToken = "solo-room-1:tok-1";
    h.fake.create.mockResolvedValue(room);
    const firstNet = createNetworkClient({ bridge: new EventBridge() });
    const roomCode = await firstNet.joinSolo();

    const reconnectedRoom = new h.FakeRoom();
    reconnectedRoom.roomId = "solo-room-1";
    reconnectedRoom.reconnectionToken = "solo-room-1:tok-2";
    h.fake.reconnect.mockResolvedValue(reconnectedRoom);
    const secondNet = createNetworkClient({ bridge: new EventBridge() });

    await expect(secondNet.tryReconnect(roomCode)).resolves.toBe(true);
    expect(h.fake.reconnect).toHaveBeenCalledWith("solo-room-1:tok-1");
    expect(loadReconnectState()?.roomCode).toBe("solo-room-1");
    expect(loadReconnectState()?.reconnectionToken).toBe("solo-room-1:tok-2");
  });

  it("Schema 状态变化广播大厅摘要，并可发送角色选择", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const lobbyState = vi.fn();
    bridge.on("net:lobby_state", lobbyState);
    const net = createNetworkClient({ bridge });
    await net.join("abc123", "seat-token");

    const playerEntries = [
      [
        "sess-1",
        {
          userId: "user-1",
          displayName: "星星",
          ready: true,
          connected: true,
          characterId: "ranger",
          weaponId: "weapon_crossbow",
          x: 10,
          y: 20,
          lastProcessedSeq: 2,
          hp: 100,
          maxHp: 100,
          level: 1,
          exp: 0,
          xpToNext: 10,
          kills: 0,
        },
      ],
      [
        "sess-2",
        {
          userId: "user-2",
          displayName: "月亮",
          ready: false,
          connected: false,
          characterId: "guardian",
          weaponId: "weapon_crossbow",
          x: 30,
          y: 40,
          lastProcessedSeq: 0,
          hp: 120,
          maxHp: 120,
          level: 1,
          exp: 0,
          xpToNext: 10,
          kills: 0,
        },
      ],
    ] as const;
    const players = new Map<string, (typeof playerEntries)[number][1]>(playerEntries);
    room.triggerState({
      code: "ABC123",
      phase: "LOBBY",
      hostId: "sess-1",
      players,
      enemies: new Map(),
      projectiles: new Map(),
    });

    expect(lobbyState).toHaveBeenCalledWith({
      code: "ABC123",
      phase: "LOBBY",
      hostId: "sess-1",
      localSessionId: "sess-1",
      players: [
        {
          sessionId: "sess-1",
          displayName: "星星",
          ready: true,
          connected: true,
          characterId: "ranger",
        },
        {
          sessionId: "sess-2",
          displayName: "月亮",
          ready: false,
          connected: false,
          characterId: "guardian",
        },
      ],
    });

    net.selectCharacter("guardian");
    expect(room.sent).toContainEqual({
      type: "lobby.select_character",
      payload: { characterId: "guardian" },
    });
  });

  it("断线触发退避重连，成功后轮换令牌并广播 reconnected", async () => {
    vi.useFakeTimers();
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const reconnecting = vi.fn();
    const reconnected = vi.fn();
    bridge.on("net:reconnecting", reconnecting);
    bridge.on("net:reconnected", reconnected);

    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    const newRoom = new h.FakeRoom();
    newRoom.reconnectionToken = "CODE:tok-2";
    h.fake.reconnect.mockResolvedValue(newRoom);

    room.triggerLeave();
    expect(reconnecting).toHaveBeenCalledWith({ attempt: 0 });

    await vi.advanceTimersByTimeAsync(600);
    expect(h.fake.reconnect).toHaveBeenCalledWith("CODE:tok-1");
    expect(reconnected).toHaveBeenCalledWith({ sessionId: "sess-1" });
    // 令牌已轮换（防旧令牌重放）
    expect(loadReconnectState()?.reconnectionToken).toBe("CODE:tok-2");
  });

  it("重连失败退避重试，超过 60 秒放弃并清令牌", async () => {
    vi.useFakeTimers();
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    h.fake.reconnect.mockRejectedValue(new Error("expired"));
    const bridge = new EventBridge();
    const disconnected = vi.fn();
    bridge.on("net:disconnected", disconnected);

    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    room.triggerLeave();
    // 分步推进越过 60 秒宽限期（一次大跨度 advance 无法完整处理 async 回调中的动态 timer 链）
    for (let i = 0; i < 14; i++) {
      await vi.advanceTimersByTimeAsync(5000);
    }

    expect(h.fake.reconnect).toHaveBeenCalled();
    expect(disconnected).toHaveBeenCalled();
    expect(loadReconnectState()).toBeNull();
  });

  it("tryReconnect 用匹配令牌成功恢复", async () => {
    saveReconnectState({
      roomCode: "ABC123",
      userId: "",
      reconnectionToken: "CODE:tok-1",
    });
    const newRoom = new h.FakeRoom();
    h.fake.reconnect.mockResolvedValue(newRoom);
    const bridge = new EventBridge();
    const connected = vi.fn();
    bridge.on("net:connected", connected);

    const net = createNetworkClient({ bridge });
    const ok = await net.tryReconnect("abc123");

    expect(ok).toBe(true);
    expect(h.fake.reconnect).toHaveBeenCalledWith("CODE:tok-1");
    expect(connected).toHaveBeenCalledWith({ sessionId: "sess-1" });
  });

  it("tryReconnect 房间码不匹配时不发起重连", async () => {
    saveReconnectState({
      roomCode: "ABC123",
      userId: "",
      reconnectionToken: "CODE:tok-1",
    });
    const bridge = new EventBridge();
    const net = createNetworkClient({ bridge });

    const ok = await net.tryReconnect("XYZ999");

    expect(ok).toBe(false);
    expect(h.fake.reconnect).not.toHaveBeenCalled();
  });

  it("tryReconnect 无令牌时返回 false", async () => {
    const bridge = new EventBridge();
    const net = createNetworkClient({ bridge });
    expect(await net.tryReconnect("ABC123")).toBe(false);
    expect(h.fake.reconnect).not.toHaveBeenCalled();
  });
});

describe("网络层延迟探测（net:latency）", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    h.fake.joinById.mockReset();
    h.fake.reconnect.mockReset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("join 后立即发送 client.ping", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");
    expect(room.sent.some((m) => m.type === "client.ping")).toBe(true);
  });

  it("收到 server.pong 后计算 RTT 并广播 net:latency", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const latency = vi.fn();
    bridge.on("net:latency", latency);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    // 模拟服务端回显：发送 ping 时的时间戳 + 30ms
    const ping = room.sent.find((m) => m.type === "client.ping");
    const ts = (ping?.payload as { ts: number } | undefined)?.ts;
    expect(typeof ts).toBe("number");
    const now = Date.now();
    vi.setSystemTime(now + 30);
    room.triggerMessage({ ts });
    expect(latency).toHaveBeenCalledWith({ latencyMs: 30 });
  });

  it("无效 pong（无 ts / 负延迟 / 超过阈值）不广播", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const latency = vi.fn();
    bridge.on("net:latency", latency);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    room.triggerMessage({});
    room.triggerMessage({ ts: "not-a-number" });
    room.triggerMessage({ ts: Date.now() + 100 }); // 负延迟
    room.triggerMessage({ ts: Date.now() - 20_000 }); // 超过阈值
    expect(latency).not.toHaveBeenCalled();
  });

  it("leave 后停止 ping 且不再响应 pong", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const latency = vi.fn();
    bridge.on("net:latency", latency);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    net.leave();
    const sentBefore = room.sent.length;
    await vi.advanceTimersByTimeAsync(5000);
    // 不再发送新 ping
    expect(room.sent.length).toBe(sentBefore);
    // 迟到的 pong 也不广播
    room.triggerMessage({ ts: Date.now() - 10 });
    expect(latency).not.toHaveBeenCalled();
  });
});

describe("网络层升级选择（M2-02）", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    h.fake.joinById.mockReset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("chooseUpgrade 发送 upgrade.choose（commandId + optionId）", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    net.chooseUpgrade("cmd-1", "up_damage");
    const sent = room.sent.find((m) => m.type === "upgrade.choose");
    expect(sent?.payload).toEqual({ commandId: "cmd-1", optionId: "up_damage" });
  });

  it("收到 game.upgrade_offer 广播 net:upgrade_offer", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const offer = vi.fn();
    bridge.on("net:upgrade_offer", offer);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    room.triggerMessageByType("game.upgrade_offer", {});
    expect(offer).toHaveBeenCalledWith({});
    void net;
  });

  it("收到 run.ended 广播 net:run_ended（M2-03 结算）", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const ended = vi.fn();
    bridge.on("net:run_ended", ended);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    const msg = { outcome: "victory", durationMs: 180_000, stats: { kills: 5 } };
    room.triggerMessageByType("run.ended", msg);
    expect(ended).toHaveBeenCalledWith(msg);
    void net;
  });
});

describe("网络层 M3 技能/交互/地图（M3-01）", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    h.fake.joinById.mockReset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("triggerActiveSkill 发送 active_skill", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    net.triggerActiveSkill();
    expect(room.sent.some((m) => m.type === "active_skill")).toBe(true);
  });

  it("interact 发送 game.interact", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    net.interact("s1");
    const sent = room.sent.find((m) => m.type === "game.interact");
    const payload = sent?.payload as { targetId?: unknown; commandId?: unknown } | undefined;
    expect(payload?.targetId).toBe("s1");
    expect(typeof payload?.commandId).toBe("string");
  });

  it("收到 game.started 携带障碍时广播 game:map_loaded", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const mapLoaded = vi.fn();
    bridge.on("game:map_loaded", mapLoaded);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    room.triggerMessageByType("game.started", {
      seed: 1,
      serverTickRate: 20,
      players: [],
      bounds: { x: 0, y: 0, width: 3840, height: 2160 },
      obstacles: [{ id: "ob_0", x: 320, y: 140, width: 60, height: 220 }],
    });
    expect(mapLoaded).toHaveBeenCalledWith({
      bounds: { x: 0, y: 0, width: 3840, height: 2160 },
      obstacles: [{ id: "ob_0", x: 320, y: 140, width: 60, height: 220 }],
    });
    void net;
  });

  it("兼容旧 game.started：无 bounds 时沿用原地图事件载荷", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const mapLoaded = vi.fn();
    bridge.on("game:map_loaded", mapLoaded);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    const obstacles = [{ id: "ob_0", x: 320, y: 140, width: 60, height: 220 }];
    room.triggerMessageByType("game.started", {
      seed: 1,
      serverTickRate: 20,
      players: [],
      obstacles,
    });

    expect(mapLoaded).toHaveBeenCalledWith({ obstacles });
    void net;
  });

  it("收到稳定 game.error 时广播给大厅 UI", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const commandError = vi.fn();
    bridge.on("net:command_error", commandError);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    room.triggerMessageByType("game.error", {
      code: "INVALID_REQUEST",
      message: "请求参数无效",
    });
    expect(commandError).toHaveBeenCalledWith({
      code: "INVALID_REQUEST",
      message: "请求参数无效",
    });
    void net;
  });
});

describe("网络层 M3-02（战斗表现/局长时长/构筑透传）", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    h.fake.joinById.mockReset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("收到 game.started 携带 durationMs 时广播 net:run_started（倒计时）", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const started = vi.fn();
    bridge.on("net:run_started", started);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    room.triggerMessageByType("game.started", {
      seed: 1,
      serverTickRate: 20,
      durationMs: 1_080_000,
      players: [],
      obstacles: [],
    });
    expect(started).toHaveBeenCalledWith({ durationMs: 1_080_000, serverTickRate: 20 });
    void net;
  });

  it("game.started 缺少 durationMs 时不广播 net:run_started（向后兼容）", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const started = vi.fn();
    bridge.on("net:run_started", started);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    room.triggerMessageByType("game.started", {
      seed: 1,
      serverTickRate: 20,
      players: [],
      obstacles: [],
    });
    expect(started).not.toHaveBeenCalled();
    void net;
  });

  it("收到 game.combat_event 广播 net:combat_event（game-feel 表现）", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const combat = vi.fn();
    bridge.on("net:combat_event", combat);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    room.triggerMessageByType("game.combat_event", {
      eventId: "tick1:a:t:hit",
      type: "hit",
      actorId: "a",
      targetId: "t",
      position: { x: 10, y: 20 },
      damage: 12,
    });
    expect(combat).toHaveBeenCalledWith({
      eventId: "tick1:a:t:hit",
      type: "hit",
      actorId: "a",
      targetId: "t",
      position: { x: 10, y: 20 },
      damage: 12,
    });
    void net;
  });

  it("非法 combat_event（未知类型/缺 eventId/坏位置）不广播", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const combat = vi.fn();
    bridge.on("net:combat_event", combat);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    room.triggerMessageByType("game.combat_event", { type: "unknown", position: { x: 1 } });
    room.triggerMessageByType("game.combat_event", { eventId: "e1", type: "hit" });
    room.triggerMessageByType("game.combat_event", { eventId: "e2", type: "kill", position: null });
    expect(combat).not.toHaveBeenCalled();
    void net;
  });

  it("run.ended 携带 build 时透传给 net:run_ended（构筑展示）", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const ended = vi.fn();
    bridge.on("net:run_ended", ended);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    const build = [
      {
        playerId: "s1",
        displayName: "星星",
        characterId: "ranger",
        weaponId: "weapon_crossbow",
        upgrades: { up_damage: 2 },
      },
    ];
    room.triggerMessageByType("run.ended", {
      outcome: "victory",
      durationMs: 180_000,
      stats: { revives: 1 },
      build,
    });
    expect(ended).toHaveBeenCalledWith({
      outcome: "victory",
      durationMs: 180_000,
      stats: { revives: 1 },
      build,
    });
    void net;
  });

  it("M3-03 state 携带 waveIndex 时广播 net:phase（HUD 阶段提示）", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const phase = vi.fn();
    bridge.on("net:phase", phase);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    room.triggerState({
      waveIndex: 4,
      players: new Map(),
      enemies: new Map(),
      projectiles: new Map(),
    });
    expect(phase).toHaveBeenCalledWith({ index: 4 });
    void net;
  });

  it("M3-03 state 无 waveIndex 时不广播 net:phase（向后兼容）", async () => {
    const room = new h.FakeRoom();
    h.fake.joinById.mockResolvedValue(room);
    const bridge = new EventBridge();
    const phase = vi.fn();
    bridge.on("net:phase", phase);
    const net = createNetworkClient({ bridge });
    await net.join("ABC123", "seat-token");

    room.triggerState({ players: new Map(), enemies: new Map(), projectiles: new Map() });
    expect(phase).not.toHaveBeenCalled();
    void net;
  });
});
