import { useEffect, useState, type JSX } from "react";
import type { EventBridge } from "../bridge/event-bridge.js";

/**
 * 延迟徽标（页面右上角）：绿色圆点 + 本地到服务器延迟（毫秒，`Nms`）。
 *
 * 数据来源：网络层延迟探测（`net:latency`），无数据时显示 `—`。
 * 组件卸载时取消订阅（on 返回的取消函数）。
 */
export function LatencyBadge({ bridge }: { bridge: EventBridge }): JSX.Element {
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  useEffect(() => {
    const unsubscribe = bridge.on("net:latency", ({ latencyMs: ms }) => setLatencyMs(ms));
    return unsubscribe;
  }, [bridge]);

  return (
    <div
      data-testid="latency-badge"
      role="status"
      aria-label="网络延迟"
      style={{
        position: "fixed",
        top: 12,
        right: 12,
        zIndex: 100,
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "4px 10px",
        background: "rgba(24, 28, 38, 0.92)",
        border: "1px solid #2a3040",
        borderRadius: 999,
        fontFamily: "system-ui, sans-serif",
        fontSize: 13,
        color: "#c8cdd6",
        lineHeight: 1,
      }}
    >
      <span
        data-testid="latency-dot"
        aria-hidden="true"
        style={{
          width: 8,
          height: 8,
          borderRadius: "50%",
          background: "#2ecc71",
          boxShadow: "0 0 4px rgba(46, 204, 113, 0.8)",
        }}
      />
      <span data-testid="latency-value">{latencyMs === null ? "—" : `${latencyMs}ms`}</span>
    </div>
  );
}
