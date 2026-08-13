import { useEffect, useState, type JSX } from "react";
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
  shieldRemaining: number;
}

/**
 * HUD（文档 5.4：HUD 属 React 层；M2-01 增加生命/等级/经验展示）。
 * 只保存最新事件快照（不逐帧保存世界状态、不存历史数组）；
 * 组件卸载时取消全部订阅（on 返回的取消函数）。
 */
export function HUD({ bridge }: { bridge: EventBridge }): JSX.Element {
  const [scene, setScene] = useState<string>("menu");
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [dir, setDir] = useState<DirectionInput | null>(null);
  const [combat, setCombat] = useState<CombatState | null>(null);

  useEffect(() => {
    const unsubscribes = [
      bridge.on("scene:change", ({ to }) => setScene(to)),
      bridge.on("world:ready", () => setScene("world")),
      bridge.on("player:position", setPos),
      bridge.on("player:input", setDir),
      bridge.on("player:combat", setCombat),
    ];
    return () => {
      for (const unsub of unsubscribes) {
        unsub();
      }
    };
  }, [bridge]);

  const hpPct = combat && combat.maxHp > 0 ? Math.round((combat.hp / combat.maxHp) * 100) : null;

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
      <span>
        场景：<b data-testid="hud-scene">{scene}</b>
      </span>
      <span data-testid="hud-position">
        位置：
        {pos ? `${pos.x}, ${pos.y}` : "—"}
      </span>
      <span data-testid="hud-input">
        输入：
        {dir
          ? ["上", "下", "左", "右"]
              .filter((_, i) => [dir.up, dir.down, dir.left, dir.right][i])
              .join(" ")
          : "—"}
      </span>
      <span data-testid="hud-hp">
        生命：
        {combat && hpPct !== null ? `${hpPct}% (${combat.hp}/${combat.maxHp})` : "—"}
      </span>
      <span data-testid="hud-level">
        等级：
        {combat ? combat.level : "—"}
      </span>
      <span data-testid="hud-exp">
        经验：
        {combat ? `${combat.exp}/${combat.xpToNext}` : "—"}
      </span>
      <span data-testid="hud-kills">
        击杀：
        {combat ? combat.kills : "—"}
      </span>
      {combat?.downed && (
        <span data-testid="hud-downed" style={{ color: "#e74c3c", fontWeight: 700 }}>
          ⚠ 倒地！等待队友救援（E）
        </span>
      )}
      {combat && !combat.downed && combat.shieldRemaining > 0 && (
        <span data-testid="hud-shield" style={{ color: "#3498db" }}>
          护盾：{Math.round(combat.shieldRemaining)}
        </span>
      )}
    </div>
  );
}
