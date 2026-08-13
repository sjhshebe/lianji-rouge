import { useEffect, useState, type JSX } from "react";
import type { EventBridge } from "../bridge/event-bridge.js";

interface RunResult {
  outcome: "victory" | "defeat" | "abandoned";
  durationMs: number;
  stats: Record<string, number>;
}

/**
 * 临时结算覆盖层（M2-03，文档 4.1 结算页：胜负、时长、统计）。
 * 数据来自服务端 `net:run_ended`（幂等只发一次，文档 8.2）。
 * 关闭后显示"再来一局"提示（重新建房由上层处理）。
 */
export function ResultOverlay({ bridge }: { bridge: EventBridge }): JSX.Element | null {
  const [result, setResult] = useState<RunResult | null>(null);

  useEffect(() => {
    const unsubscribe = bridge.on("net:run_ended", (msg) => setResult(msg));
    return unsubscribe;
  }, [bridge]);

  if (!result) {
    return null;
  }

  const minutes = Math.floor(result.durationMs / 60_000);
  const seconds = Math.round((result.durationMs % 60_000) / 1000);
  const title =
    result.outcome === "victory" ? "胜利！" : result.outcome === "defeat" ? "团灭" : "对局中止";
  const color = result.outcome === "victory" ? "#2ecc71" : "#e74c3c";

  return (
    <div
      data-testid="result-overlay"
      role="dialog"
      aria-label="结算"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 130,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(10, 12, 18, 0.85)",
        fontFamily: "system-ui, sans-serif",
      }}
    >
      <div
        style={{
          width: 460,
          maxWidth: "92vw",
          padding: 28,
          background: "#181c26",
          border: "1px solid #2a3040",
          borderRadius: 12,
          color: "#c8cdd6",
        }}
      >
        <h2 style={{ margin: 0, fontSize: 28, color }}>{title}</h2>
        <p style={{ margin: "8px 0 20px", fontSize: 14, color: "#95a5a6" }}>
          用时 {minutes} 分 {seconds} 秒
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px 16px" }}>
          <div>团队击杀</div>
          <div data-testid="stat-kills" style={{ textAlign: "right", fontWeight: 600 }}>
            {result.stats.kills ?? 0}
          </div>
          <div>造成伤害</div>
          <div data-testid="stat-damage" style={{ textAlign: "right", fontWeight: 600 }}>
            {Math.round(result.stats.damageDealt ?? 0)}
          </div>
          <div>承受伤害</div>
          <div data-testid="stat-taken" style={{ textAlign: "right", fontWeight: 600 }}>
            {Math.round(result.stats.damageTaken ?? 0)}
          </div>
          <div>升级总数</div>
          <div data-testid="stat-levels" style={{ textAlign: "right", fontWeight: 600 }}>
            {result.stats.levels ?? 0}
          </div>
        </div>
        <p style={{ marginTop: 20, fontSize: 12, color: "#5d6d7e" }}>
          返回房间后可再来一局（重新建房流程）
        </p>
      </div>
    </div>
  );
}
