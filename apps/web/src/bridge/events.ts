/**
 * React 与 Phaser 之间的类型化事件契约（文档 5.4）。
 *
 * 边界规则：
 * - Phaser → React：世界渲染事件摘要（场景就绪、切换、玩家输入/位置节流快照）；
 * - React → Phaser：游戏生命周期控制（开始/暂停/恢复/销毁）；
 * - React 不逐帧保存世界状态，只接收事件摘要；Phaser 场景不直接发 HTTP。
 */

/** 单个敌人快照（M3-02：含 AI 状态用于危险预警）。 */
export interface EnemySnapshot {
  id: string;
  typeId: string;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  radius: number;
  behaviorType: string;
  affixIds: string[];
  /** M3-02：AI 状态（windup/charging 等，客户端危险预警）。 */
  aiState: string;
}

/** 单个玩家快照（M3-02：含角色/技能/救援/连接状态，HUD 队友列表与技能冷却）。 */
export interface PlayerSnapshot {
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
}

/** React 大厅界面需要的权威房间摘要。 */
export interface LobbyState {
  code: string;
  phase: "LOBBY" | "LOADING" | "IN_GAME" | "SETTLING" | "CLOSED";
  hostId: string;
  localSessionId: string;
  players: Array<{
    sessionId: string;
    displayName: string;
    ready: boolean;
    connected: boolean;
    characterId: string;
  }>;
}

/** 全部事件映射：事件名 → 载荷类型。新增事件必须在此登记，保证两端类型一致。 */
export interface BridgeEvents {
  /** Phaser 世界场景就绪（首次 create 完成）。 */
  "world:ready": { width: number; height: number };
  /** 场景切换完成。 */
  "scene:change": { from: string; to: string };
  /** 玩家方向输入摘要（节流后，非逐帧）。 */
  "player:input": { up: boolean; down: boolean; left: boolean; right: boolean };
  /** 玩家位置快照（节流后，仅供 HUD/调试展示）。 */
  "player:position": { x: number; y: number };
  /** Phaser → React：本地玩家战斗状态（M2-01/M3，HUD 展示）。 */
  "player:combat": {
    hp: number;
    maxHp: number;
    level: number;
    exp: number;
    xpToNext: number;
    kills: number;
    downed: boolean;
    activeCooldownMs: number;
    activeCooldownMaxMs: number;
    shieldRemaining: number;
  };
  /** Phaser → React：队友列表（含本地玩家，M3-02 正式 HUD 左侧队友栏）。 */
  "player:team": Array<{
    sessionId: string;
    displayName: string;
    characterId: string;
    hp: number;
    maxHp: number;
    level: number;
    downed: boolean;
    connected: boolean;
    isLocal: boolean;
  }>;
  /** Phaser → React：Boss 血条数据（M3-02；无 Boss 时为 null）。 */
  "player:boss": { hp: number; maxHp: number } | null;
  /** Phaser → React：本地玩家待选升级选项（M2-02；空数组表示关闭弹窗）。 */
  "player:upgrade_options": { options: string[]; upgrades: Record<string, number> };
  /** React → Phaser：M3 主动技能触发（Space）。 */
  "game:active_skill": Record<string, never>;
  /** React → Phaser：M3 交互（E，救援倒地队友）。 */
  "game:interact": Record<string, never>;
  /** React → Phaser：M3 地图障碍已加载（种子驱动，渲染用）。 */
  "game:map_loaded": {
    obstacles: Array<{ id: string; x: number; y: number; width: number; height: number }>;
    bounds?: { x: number; y: number; width: number; height: number };
  };
  /** React → Phaser：对局开始元信息（M3-02：局长时长倒计时）。 */
  "game:run_started": { durationMs: number; serverTickRate: number };
  /** React → Phaser：当前波次阶段索引（M3-03：服务端权威，HUD 阶段提示）。 */
  "net:phase": { index: number };
  /** React → Phaser：反馈可访问性设置（M3-02 game-feel：降低震动/关闭伤害数字）。 */
  "fx:settings": { screenShake: boolean; damageNumbers: boolean };
  /** React → Phaser：进入世界场景。 */
  "game:start": Record<string, never>;
  /** React → Phaser：暂停游戏循环。 */
  "game:pause": Record<string, never>;
  /** React → Phaser：恢复游戏循环。 */
  "game:resume": Record<string, never>;
  /** React → Phaser：销毁游戏实例（组件卸载）。 */
  "game:destroy": Record<string, never>;
  /** React → Phaser：结算页"再来一局"（App 返回大厅视图，重建房间）。 */
  "game:restart": Record<string, never>;

  // ---------- 网络层（M1-07）----------

  /** Phaser → React：请求发送一帧输入（seq 由场景维护）。 */
  "net:send_input": {
    seq: number;
    moveX: number;
    moveY: number;
    aimX: number;
    aimY: number;
    buttons: number;
  };
  /** React → Phaser：网络已连接（携带本地 sessionId）。 */
  "net:connected": { sessionId: string };
  /** React → Phaser：网络断开/错误。 */
  "net:disconnected": { reason: string };
  /** React → Phaser：正在退避重连（携带第几次尝试，从 0 起）。 */
  "net:reconnecting": { attempt: number };
  /** React → Phaser：重连成功（携带本地 sessionId）。 */
  "net:reconnected": { sessionId: string };
  /** React → Phaser：本地到服务器的往返延迟（毫秒，延迟探测）。 */
  "net:latency": { latencyMs: number };
  /** 网络层 → React：大厅权威状态（每次 Colyseus Schema 状态变化时更新）。 */
  "net:lobby_state": LobbyState;
  /** 网络层 → React：服务端拒绝了一条大厅/游戏命令。 */
  "net:command_error": { code: string; message: string };
  /** React → Phaser：服务端通知本玩家进行升级三选一（权威选项在快照中）。 */
  "net:upgrade_offer": Record<string, never>;
  /** React → Phaser：战斗表现事件（M3-02 game-feel：伤害数字/震动/预警；非权威事实）。 */
  "net:combat_event": {
    eventId: string;
    type: "hit" | "kill" | "down" | "revive" | "player_hit";
    actorId?: string;
    targetId?: string;
    position: { x: number; y: number };
    damage?: number;
  };
  /** React → Phaser：对局开始（game.started，含局长时长，M3-02）。 */
  "net:run_started": { durationMs: number; serverTickRate: number };
  /** React → Phaser：临时结算结果（服务端权威，M2-03；M3-02 增加救援统计与构筑）。 */
  "net:run_ended": {
    outcome: "victory" | "defeat" | "abandoned";
    durationMs: number;
    stats: Record<string, number>;
    /** M3-02：每玩家构筑摘要（结算页展示）。 */
    build?: Array<{
      playerId: string;
      displayName: string;
      characterId: string;
      weaponId: string;
      upgrades: Record<string, number>;
    }>;
  };
  /** React → Phaser：服务端权威快照（玩家/敌人/投射物/升级/障碍状态）。 */
  "net:snapshot": {
    /** 接收时刻（客户端本地毫秒时间戳，插值用）。 */
    receivedAt: number;
    players: PlayerSnapshot[];
    enemies: EnemySnapshot[];
    projectiles: Array<{
      id: string;
      ownerId: string;
      ownerType: string;
      weaponId: string;
      x: number;
      y: number;
      radius: number;
    }>;
    /** M3 地图障碍（客户端渲染，种子驱动；由 game:map_loaded 单独下发）。 */
    obstacles?: Array<{ id: string; x: number; y: number; width: number; height: number }>;
  };
}

/** 事件名联合类型。 */
export type BridgeEventName = keyof BridgeEvents;

/** 单事件监听器。 */
export type BridgeListener<K extends BridgeEventName> = (payload: BridgeEvents[K]) => void;
