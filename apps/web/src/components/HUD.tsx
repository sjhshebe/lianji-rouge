import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import type { EventBridge } from "../bridge/event-bridge.js";
import type { DirectionInput } from "../game/input.js";

interface CombatState {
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
}

interface Teammate {
  sessionId: string;
  displayName: string;
  characterId: string;
  hp: number;
  maxHp: number;
  level: number;
  downed: boolean;
  connected: boolean;
  isLocal: boolean;
}

interface FxSettings {
  screenShake: boolean;
  damageNumbers: boolean;
}

/** 可访问性设置存储键（文档 4.4：支持界面缩放、屏幕震动开关、伤害数字开关）。 */
const FX_SETTINGS_KEY = "roguelink.fx";

function loadFxSettings(): FxSettings {
  try {
    const raw = localStorage.getItem(FX_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<FxSettings>;
      return {
        screenShake: parsed.screenShake !== false,
        damageNumbers: parsed.damageNumbers !== false,
      };
    }
  } catch {
    // 存储不可用（隐私模式等）：使用默认值
  }
  return { screenShake: true, damageNumbers: true };
}

/** 格式化剩余时间为 M:SS。 */
function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** M3-03 阶段名称（与 content run.waves 5 阶段顺序一致，服务端同步 waveIndex 驱动）。 */
const PHASE_NAMES = ["熟悉期", "构筑期", "增压期", "成型期", "Boss 战"];

/**
 * HUD（文档 5.4：HUD 属 React 层；M2-01 生命/等级/经验；M3-02 正式 HUD）。
 * 信息层级（文档 4.3）：
 * - 左下：本地生命条、等级/经验条、主动技能冷却（进度）；
 * - 左侧：队友列表（生命、倒地、断线状态）；
 * - 顶部中央：剩余时间倒计时（net:run_started 局长时长驱动）+ Boss 血条；
 * - 可访问性：降低屏幕震动 / 关闭伤害数字（localStorage 持久化，文档 4.4）。
 * 只保存最新事件快照；组件卸载时取消全部订阅。
 */
export function HUD({ bridge }: { bridge: EventBridge }): JSX.Element {
  const [scene, setScene] = useState<string>("menu");
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [dir, setDir] = useState<DirectionInput | null>(null);
  const [combat, setCombat] = useState<CombatState | null>(null);
  const [team, setTeam] = useState<Teammate[]>([]);
  const [boss, setBoss] = useState<{ hp: number; maxHp: number } | null>(null);
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const [phaseIndex, setPhaseIndex] = useState<number | null>(null);
  const [fx, setFx] = useState<FxSettings>(loadFxSettings);
  const runEndsAtRef = useRef<number | null>(null);

  /** 应用可访问性设置：更新状态 + 通知 Phaser + 持久化（文档 4.4）。 */
  const applyFx = useCallback(
    (next: FxSettings): void => {
      setFx(next);
      bridge.emit("fx:settings", next);
      try {
        localStorage.setItem(FX_SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // 存储不可用时忽略（设置仅本次会话生效）
      }
    },
    [bridge],
  );

  useEffect(() => {
    // 倒计时驱动：每秒按真实时间计算剩余（不受暂停/卡顿影响）
    const timer = setInterval(() => {
      if (runEndsAtRef.current !== null) {
        setRemainingMs(Math.max(0, runEndsAtRef.current - Date.now()));
      }
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const unsubscribes = [
      bridge.on("scene:change", ({ to }) => setScene(to)),
      bridge.on("world:ready", () => setScene("world")),
      bridge.on("player:position", setPos),
      bridge.on("player:input", setDir),
      bridge.on("player:combat", setCombat),
      bridge.on("player:team", setTeam),
      bridge.on("player:boss", setBoss),
      bridge.on("net:run_started", ({ durationMs }) => {
        runEndsAtRef.current = Date.now() + durationMs;
        setRemainingMs(durationMs);
      }),
      // M3-03 阶段提示（服务端权威 waveIndex）
      bridge.on("net:phase", ({ index }) => setPhaseIndex(index)),
    ];
    // 挂载时同步一次可访问性设置（Phaser 场景可能已就绪）
    bridge.emit("fx:settings", fx);
    return () => {
      for (const unsub of unsubscribes) {
        unsub();
      }
    };
  }, [bridge]);

  const hpPct = combat && combat.maxHp > 0 ? Math.round((combat.hp / combat.maxHp) * 100) : null;
  const expPct =
    combat && combat.xpToNext > 0
      ? Math.round(Math.min(100, (combat.exp / combat.xpToNext) * 100))
      : 0;
  const skillReady =
    combat !== null && combat.activeCooldownMaxMs > 0 && combat.activeCooldownMs <= 0;
  const skillPct =
    combat && combat.activeCooldownMaxMs > 0
      ? Math.max(
          0,
          Math.min(
            100,
            ((combat.activeCooldownMaxMs - combat.activeCooldownMs) / combat.activeCooldownMaxMs) *
              100,
          ),
        )
      : 100;
  const bossPct =
    boss && boss.maxHp > 0 ? Math.max(0, Math.min(100, (boss.hp / boss.maxHp) * 100)) : 0;

  return (
    <div
      style={{
        display: "flex",
        gap: 16,
        justifyContent: "space-between",
        maxWidth: 1280,
        margin: "8px auto 0",
        padding: "8px 12px",
        background: "#181c26",
        border: "1px solid #2a3040",
        borderRadius: 8,
        fontFamily: "system-ui, sans-serif",
        fontSize: 14,
        color: "#c8cdd6",
      }}
    >
      {/* 左侧：队友列表（文档 4.3：队友头像/颜色、生命、倒地和断线状态） */}
      <div style={{ minWidth: 150 }}>
        <div style={{ fontSize: 12, color: "#5d6d7e", marginBottom: 4 }}>队友</div>
        {team.length === 0 && <div style={{ fontSize: 12, color: "#5d6d7e" }}>—</div>}
        {team.map((t) => (
          <div
            key={t.sessionId}
            data-testid="hud-teammate"
            style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}
          >
            <span style={{ color: t.isLocal ? "#3498db" : "#e67e22" }}>●</span>
            <span
              style={{
                maxWidth: 72,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {t.displayName}
              {t.isLocal ? "（我）" : ""}
            </span>
            <span style={{ color: t.downed ? "#e74c3c" : t.connected ? "#2ecc71" : "#95a5a6" }}>
              {t.downed
                ? "倒地"
                : t.connected
                  ? `${Math.round((t.hp / Math.max(1, t.maxHp)) * 100)}%`
                  : "断线"}
            </span>
          </div>
        ))}
      </div>

      {/* 中部：倒计时 + 阶段 + Boss 血条（文档 4.3 顶部中央） */}
      <div style={{ flex: 1, textAlign: "center" }}>
        <div data-testid="hud-timer" style={{ fontSize: 18, fontWeight: 700, color: "#ecf0f1" }}>
          {remainingMs === null ? "--:--" : formatRemaining(remainingMs)}
        </div>
        {/* M3-03 当前阶段提示（服务端权威 waveIndex） */}
        {phaseIndex !== null && phaseIndex >= 0 && phaseIndex < PHASE_NAMES.length && (
          <div data-testid="hud-phase" style={{ fontSize: 12, color: "#95a5a6", marginTop: 2 }}>
            阶段 {phaseIndex + 1}/{PHASE_NAMES.length} · {PHASE_NAMES[phaseIndex]}
          </div>
        )}
        {boss && (
          <div data-testid="hud-boss" style={{ marginTop: 4 }}>
            <div style={{ fontSize: 11, color: "#8e44ad", marginBottom: 2 }}>Boss</div>
            <div
              style={{
                width: 320,
                height: 10,
                background: "#2a3040",
                borderRadius: 5,
                overflow: "hidden",
                margin: "0 auto",
              }}
            >
              <div
                style={{
                  width: `${bossPct}%`,
                  height: "100%",
                  background: "#8e44ad",
                  transition: "width 120ms linear",
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* 右侧：本地状态（生命/等级/经验/技能） + 调试信息 + 可访问性 */}
      <div style={{ minWidth: 280 }}>
        <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "flex-end" }}>
          <span data-testid="hud-hp">
            生命：
            {combat && hpPct !== null ? `${hpPct}% (${combat.hp}/${combat.maxHp})` : "—"}
          </span>
          <span data-testid="hud-level">等级：{combat ? combat.level : "—"}</span>
          <span data-testid="hud-exp">
            经验：{combat ? `${combat.exp}/${combat.xpToNext}` : "—"}
          </span>
          <span data-testid="hud-kills">击杀：{combat ? combat.kills : "—"}</span>
        </div>
        {/* 生命条 */}
        <div
          style={{
            marginTop: 4,
            height: 8,
            background: "#2a3040",
            borderRadius: 4,
            overflow: "hidden",
          }}
        >
          <div
            data-testid="hud-hp-bar"
            style={{
              width: `${hpPct ?? 0}%`,
              height: "100%",
              background: hpPct !== null && hpPct <= 30 ? "#e74c3c" : "#2ecc71",
              transition: "width 120ms linear",
            }}
          />
        </div>
        {/* 经验条 */}
        <div
          style={{
            marginTop: 2,
            height: 6,
            background: "#2a3040",
            borderRadius: 3,
            overflow: "hidden",
          }}
        >
          <div
            data-testid="hud-exp-bar"
            style={{
              width: `${expPct}%`,
              height: "100%",
              background: "#3498db",
              transition: "width 120ms linear",
            }}
          />
        </div>
        {/* 主动技能冷却 */}
        {combat && combat.activeCooldownMaxMs > 0 && (
          <div data-testid="hud-skill" style={{ marginTop: 4, fontSize: 12 }}>
            <span style={{ color: skillReady ? "#2ecc71" : "#95a5a6" }}>
              技能{" "}
              {skillReady ? "就绪 (Space)" : `冷却中 ${Math.ceil(combat.activeCooldownMs / 1000)}s`}
            </span>
            <div
              style={{
                marginTop: 2,
                height: 5,
                background: "#2a3040",
                borderRadius: 3,
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: `${skillPct}%`,
                  height: "100%",
                  background: skillReady ? "#2ecc71" : "#f39c12",
                  transition: "width 120ms linear",
                }}
              />
            </div>
          </div>
        )}
        {/* 倒地 / 护盾状态 */}
        {combat?.downed && (
          <div data-testid="hud-downed" style={{ color: "#e74c3c", fontWeight: 700, marginTop: 2 }}>
            ⚠ 倒地！等待队友救援（E）
          </div>
        )}
        {combat && !combat.downed && combat.shieldRemaining > 0 && (
          <div data-testid="hud-shield" style={{ color: "#3498db", marginTop: 2 }}>
            护盾：{Math.round(combat.shieldRemaining)}
          </div>
        )}
        {/* 调试信息（保留 testid 兼容） */}
        <div style={{ marginTop: 4, display: "flex", gap: 12, fontSize: 11, color: "#5d6d7e" }}>
          <span>
            场景：<b data-testid="hud-scene">{scene}</b>
          </span>
          <span data-testid="hud-position">位置：{pos ? `${pos.x}, ${pos.y}` : "—"}</span>
          <span data-testid="hud-input">
            输入：
            {dir
              ? ["上", "下", "左", "右"]
                  .filter((_, i) => [dir.up, dir.down, dir.left, dir.right][i])
                  .join(" ")
              : "—"}
          </span>
        </div>
        {/* 可访问性开关（文档 4.4） */}
        <div style={{ marginTop: 4, display: "flex", gap: 12, fontSize: 11, color: "#95a5a6" }}>
          <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <input
              type="checkbox"
              data-testid="fx-shake"
              checked={fx.screenShake}
              onChange={(e) => applyFx({ ...fx, screenShake: e.target.checked })}
            />
            降低屏幕震动
          </label>
          <label style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <input
              type="checkbox"
              data-testid="fx-damage-numbers"
              checked={fx.damageNumbers}
              onChange={(e) => applyFx({ ...fx, damageNumbers: e.target.checked })}
            />
            伤害数字
          </label>
        </div>
      </div>
    </div>
  );
}
