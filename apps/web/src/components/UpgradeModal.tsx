import { useEffect, useRef, useState, type JSX } from "react";
import type { EventBridge } from "../bridge/event-bridge.js";

interface UpgradeModalProps {
  bridge: EventBridge;
  /** 选择升级的回调；始终引用最新网络层（GamePage 用 ref 包装，避免 null）。 */
  chooseUpgrade: (commandId: string, optionId: string) => void;
}

/**
 * 升级三选一弹窗（M2-02，文档 5.4：升级选择在 React 层）。
 *
 * 数据来源：场景从服务端 Schema 快照提取本地玩家待选选项，
 * 经 `player:upgrade_options` 事件驱动显示（重连后仍显示，文档 3.7）。
 * 选择通过 chooseUpgrade 回调发送 `upgrade.choose`（commandId 幂等，服务端判定合法性）。
 */
export function UpgradeModal({ bridge, chooseUpgrade }: UpgradeModalProps): JSX.Element | null {
  const [options, setOptions] = useState<string[]>([]);
  const [upgrades, setUpgrades] = useState<Record<string, number>>({});
  const commandSeq = useRef(0);
  const chooseRef = useRef<((id: string) => void) | null>(null);

  const choose = (optionId: string): void => {
    commandSeq.current += 1;
    const commandId = `up_${Date.now()}_${commandSeq.current}`;
    chooseUpgrade(commandId, optionId);
  };
  chooseRef.current = choose;

  useEffect(() => {
    const unsubscribe = bridge.on("player:upgrade_options", ({ options: opts, upgrades: ups }) => {
      setOptions(opts);
      setUpgrades(ups);
    });
    // 1/2/3 快捷键选择（文档 3.3 操作方案）
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "1" || e.key === "2" || e.key === "3") {
        const index = Number(e.key) - 1;
        setOptions((current) => {
          const opt = current[index];
          if (opt) {
            chooseRef.current?.(opt);
          }
          return current;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      unsubscribe();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [bridge]);

  if (options.length === 0) {
    return null;
  }

  return (
    <div
      data-testid="upgrade-modal"
      role="dialog"
      aria-label="升级选择"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 120,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "rgba(10, 12, 18, 0.72)",
        fontFamily: "system-ui, sans-serif",
      }}
    >
      <div
        style={{
          width: 720,
          maxWidth: "92vw",
          padding: 24,
          background: "#181c26",
          border: "1px solid #2a3040",
          borderRadius: 12,
        }}
      >
        <h2 style={{ margin: "0 0 4px", fontSize: 20, color: "#ecf0f1" }}>选择一项升级</h2>
        <p style={{ margin: "0 0 16px", fontSize: 13, color: "#95a5a6" }}>
          选择期间战斗持续进行，可随时移动与攻击
        </p>
        <div style={{ display: "flex", gap: 12 }}>
          {options.map((id, index) => {
            const current = upgrades[id] ?? 0;
            const maxLevel = 5; // 展示上限（与内容配置 maxLevel 一致），服务端实际判定
            return (
              <button
                key={id}
                type="button"
                data-testid={`upgrade-option-${index}`}
                onClick={() => choose(id)}
                style={{
                  flex: 1,
                  padding: "14px 12px",
                  background: "#1f2430",
                  border: "1px solid #2a3040",
                  borderRadius: 8,
                  cursor: "pointer",
                  textAlign: "left",
                  color: "#c8cdd6",
                  fontFamily: "inherit",
                }}
              >
                <div style={{ fontSize: 14, fontWeight: 600, color: "#ecf0f1" }}>{id}</div>
                <div style={{ marginTop: 6, fontSize: 12, color: "#95a5a6" }}>
                  等级 {current} / {maxLevel}
                </div>
                <div style={{ marginTop: 4, fontSize: 12, color: "#2ecc71" }}>
                  按 {index + 1} 或点击
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
