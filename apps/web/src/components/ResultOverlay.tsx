import { useEffect, useState, type JSX } from "react";
import type { EventBridge } from "../bridge/event-bridge.js";

interface BuildEntry {
  playerId: string;
  displayName: string;
  characterId: string;
  weaponId: string;
  upgrades: Record<string, number>;
}

interface RunResult {
  outcome: "victory" | "defeat" | "abandoned";
  durationMs: number;
  stats: Record<string, number>;
  build?: BuildEntry[];
}

/** 升级 id 简名（展示用；正式本地化文案由后续 i18n 任务处理）。 */
function upgradeShortName(id: string): string {
  return id.replace(/^up_/, "").replace(/_/g, " ");
}

/**
 * 结算覆盖层（M2-03 基础 + M3-02 扩展，文档 4.1 结算页）：
 * - 胜负、用时、团队击杀/伤害/承伤/救援/升级（服务端权威，幂等只发一次，文档 8.2）；
 * - 每玩家构筑摘要（角色、武器、升级列表，来自 run.ended build）；
 * - 个人明细（击杀/伤害/等级，来自 stats 的 `kills_<playerId>` 等字段）；
 * - 再来一局按钮：发出 game:restart，由 App 返回大厅重新建房。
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
          width: 560,
          maxWidth: "92vw",
          maxHeight: "88vh",
          overflowY: "auto",
          padding: 28,
          background: "#181c26",
          border: "1px solid #2a3040",
          borderRadius: 12,
          color: "#c8cdd6",
        }}
      >
        <h2 style={{ margin: 0, fontSize: 28, color }}>{title}</h2>
        <p style={{ margin: "8px 0 16px", fontSize: 14, color: "#95a5a6" }}>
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
          <div>救援次数</div>
          <div data-testid="stat-revives" style={{ textAlign: "right", fontWeight: 600 }}>
            {result.stats.revives ?? 0}
          </div>
          <div>升级总数</div>
          <div data-testid="stat-levels" style={{ textAlign: "right", fontWeight: 600 }}>
            {result.stats.levels ?? 0}
          </div>
        </div>

        {/* M3-02 构筑展示：每玩家角色/武器/升级列表（文档 4.1 结算构筑） */}
        {result.build && result.build.length > 0 && (
          <div style={{ marginTop: 20 }}>
            <div style={{ fontSize: 13, color: "#5d6d7e", marginBottom: 8 }}>本局构筑</div>
            {result.build.map((b) => {
              const upgradeEntries = Object.entries(b.upgrades);
              const perKills = result.stats[`kills_${b.playerId}`] ?? 0;
              const perDamage = Math.round(result.stats[`damage_${b.playerId}`] ?? 0);
              const perLevel = result.stats[`level_${b.playerId}`] ?? 1;
              return (
                <div
                  key={b.playerId}
                  data-testid="result-build"
                  style={{
                    padding: "10px 12px",
                    marginBottom: 8,
                    background: "#1f2430",
                    border: "1px solid #2a3040",
                    borderRadius: 8,
                    fontSize: 13,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontWeight: 600,
                      color: "#ecf0f1",
                    }}
                  >
                    <span>
                      {b.displayName} · {b.characterId} · {b.weaponId}
                    </span>
                    <span style={{ color: "#95a5a6" }}>Lv.{perLevel}</span>
                  </div>
                  <div style={{ marginTop: 2, color: "#7f8c8d", fontSize: 12 }}>
                    击杀 {perKills} · 伤害 {perDamage}
                  </div>
                  <div style={{ marginTop: 6, display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {upgradeEntries.length === 0 && (
                      <span style={{ color: "#5d6d7e" }}>无升级</span>
                    )}
                    {upgradeEntries.map(([id, level]) => (
                      <span
                        key={id}
                        data-testid="result-upgrade"
                        style={{
                          padding: "2px 8px",
                          background: "#2a3040",
                          borderRadius: 10,
                          fontSize: 11,
                          color: "#c8cdd6",
                        }}
                      >
                        {upgradeShortName(id)} ×{level}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* M3-02 再来一局：返回大厅重新建房（App 处理 game:restart） */}
        <div style={{ marginTop: 20, display: "flex", gap: 10, justifyContent: "center" }}>
          <button
            type="button"
            data-testid="result-restart"
            onClick={() => bridge.emit("game:restart", {})}
            style={{
              padding: "10px 22px",
              fontSize: 15,
              fontWeight: 600,
              borderRadius: 8,
              border: "none",
              background: "#2ecc71",
              color: "#fff",
              cursor: "pointer",
            }}
          >
            再来一局
          </button>
        </div>
      </div>
    </div>
  );
}
