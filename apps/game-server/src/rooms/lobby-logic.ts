import { assertTransition, type RoomPhase } from "./state-machine.ts";

export interface PlayerInfo {
  sessionId: string;
  userId: string;
  displayName: string;
  ready: boolean;
  connected: boolean;
  /** 大厅阶段所选角色；默认由内容包的首个角色决定。 */
  characterId: string;
}

export class LobbyLogicError extends Error {
  constructor(
    readonly code: "ROOM_FULL" | "GAME_ALREADY_STARTED" | "INVALID_REQUEST" | "NOT_HOST",
  ) {
    super(code);
    this.name = "LobbyLogicError";
  }
}

export interface LobbyLogicOptions {
  code: string;
  maxPlayers: number;
  /** 大厅空闲超时（毫秒），默认 10 分钟（文档 4.2）。 */
  idleTimeoutMs?: number;
}

/**
 * 大厅核心逻辑（与 Colyseus 解耦，便于单元测试）：
 * 加入/离开、准备、选角、房主开始、空闲超时、阶段转换。
 * 阶段转换仅由此类（服务端）执行。
 */
export class LobbyLogic {
  readonly code: string;
  readonly maxPlayers: number;
  readonly idleTimeoutMs: number;

  private playersMap = new Map<string, PlayerInfo>();
  private host: string | null = null;
  private phase: RoomPhase = "LOBBY";
  private lastActivityAt = Date.now();
  private disposed = false;
  private loadedSet = new Set<string>();

  constructor(options: LobbyLogicOptions) {
    this.code = options.code;
    this.maxPlayers = options.maxPlayers;
    this.idleTimeoutMs = options.idleTimeoutMs ?? 10 * 60 * 1000;
  }

  get players(): readonly PlayerInfo[] {
    return [...this.playersMap.values()];
  }

  get playerCount(): number {
    return this.playersMap.size;
  }

  get hostId(): string | null {
    return this.host;
  }

  get currentPhase(): RoomPhase {
    return this.phase;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /** 是否所有已加入玩家均已加载完成（LOADING → IN_GAME 条件）。 */
  get allLoaded(): boolean {
    return (
      this.playersMap.size > 0 && [...this.playersMap.keys()].every((id) => this.loadedSet.has(id))
    );
  }

  /** 大厅空闲判定：无活动超过 idleTimeoutMs。 */
  isIdle(now: number = Date.now()): boolean {
    return now - this.lastActivityAt >= this.idleTimeoutMs;
  }

  touch(now: number = Date.now()): void {
    this.lastActivityAt = now;
  }

  /** 加入：满员/已开始/重复会话均拒绝；首个加入者为房主。 */
  join(sessionId: string, input: { userId: string; displayName: string }): PlayerInfo {
    this.ensureActive();
    if (this.phase !== "LOBBY") {
      throw new LobbyLogicError("GAME_ALREADY_STARTED");
    }
    if (this.playersMap.has(sessionId)) {
      throw new LobbyLogicError("INVALID_REQUEST");
    }
    if (this.playersMap.size >= this.maxPlayers) {
      throw new LobbyLogicError("ROOM_FULL");
    }
    const player: PlayerInfo = {
      sessionId,
      userId: input.userId,
      displayName: input.displayName,
      ready: false,
      connected: true,
      characterId: "ranger",
    };
    this.playersMap.set(sessionId, player);
    if (this.host === null) {
      this.host = sessionId;
    }
    this.touch();
    return player;
  }

  /** 离开：移除玩家；房主离开则转移给最早加入的在线玩家；全部离开返回 true。 */
  leave(sessionId: string): { empty: boolean; newHost: string | null } {
    this.playersMap.delete(sessionId);
    this.loadedSet.delete(sessionId);
    if (this.host === sessionId) {
      this.transferHost();
    }
    this.touch();
    return { empty: this.playersMap.size === 0, newHost: this.host };
  }

  /** 设置准备状态（仅 LOBBY）。 */
  setReady(sessionId: string, ready: boolean): void {
    this.ensureActive();
    const player = this.playersMap.get(sessionId);
    if (!player) {
      throw new LobbyLogicError("INVALID_REQUEST");
    }
    if (this.phase !== "LOBBY") {
      throw new LobbyLogicError("GAME_ALREADY_STARTED");
    }
    player.ready = ready;
    this.touch();
  }

  /** 返回大厅中指定玩家的当前信息，供 Room Schema 做权威状态同步。 */
  getPlayer(sessionId: string): PlayerInfo | undefined {
    return this.playersMap.get(sessionId);
  }

  /** 选择角色（仅 LOBBY，characterId 校验由协议层完成）。 */
  selectCharacter(sessionId: string, characterId: string): void {
    this.ensureActive();
    const player = this.playersMap.get(sessionId);
    if (!player) {
      throw new LobbyLogicError("INVALID_REQUEST");
    }
    if (this.phase !== "LOBBY") {
      throw new LobbyLogicError("GAME_ALREADY_STARTED");
    }
    // 角色内容校验由 content-schema/Room handler 承担；LobbyLogic 只负责阶段与身份。
    player.characterId = characterId;
    this.touch();
  }

  /** 房主开始：必须是房主、至少 1 人、全员准备（文档 4.2）。 */
  start(requesterSessionId: string): void {
    this.ensureActive();
    if (requesterSessionId !== this.host) {
      throw new LobbyLogicError("NOT_HOST");
    }
    if (this.playersMap.size === 0 || ![...this.playersMap.values()].every((p) => p.ready)) {
      throw new LobbyLogicError("INVALID_REQUEST");
    }
    assertTransition(this.phase, "LOADING");
    this.phase = "LOADING";
    this.touch();
  }

  /** 客户端资源加载完成（LOADING 阶段）；全员完成后进入 IN_GAME。重复上报幂等。 */
  markLoaded(sessionId: string): void {
    this.ensureActive();
    // 幂等：IN_GAME 阶段重复上报（如重连）不视为错误
    if (this.phase === "IN_GAME" && this.loadedSet.has(sessionId)) {
      return;
    }
    if (this.phase !== "LOADING") {
      throw new LobbyLogicError("GAME_ALREADY_STARTED");
    }
    if (!this.playersMap.has(sessionId)) {
      throw new LobbyLogicError("INVALID_REQUEST");
    }
    this.loadedSet.add(sessionId);
    if (this.allLoaded) {
      assertTransition(this.phase, "IN_GAME");
      this.phase = "IN_GAME";
    }
    this.touch();
  }

  /** Re-evaluate LOADING after a player leaves; remaining loaded players may advance. */
  advanceLoadedPlayers(): void {
    this.ensureActive();
    if (this.phase !== "LOADING" || !this.allLoaded) {
      throw new LobbyLogicError("INVALID_REQUEST");
    }
    assertTransition(this.phase, "IN_GAME");
    this.phase = "IN_GAME";
    this.touch();
  }

  /** 进入 SETTLING（结算阶段，由对局完成逻辑触发）。 */
  beginSettling(): void {
    this.ensureActive();
    assertTransition(this.phase, "SETTLING");
    this.phase = "SETTLING";
  }

  /** 关闭房间：标记已清理，后续操作全部拒绝。 */
  close(): void {
    if (!this.disposed) {
      this.disposed = true;
      this.playersMap.clear();
      this.loadedSet.clear();
      this.host = null;
    }
  }

  private transferHost(): void {
    const next = this.playersMap.keys().next();
    this.host = next.done ? null : next.value;
  }

  private ensureActive(): void {
    if (this.disposed) {
      throw new LobbyLogicError("GAME_ALREADY_STARTED");
    }
  }
}
