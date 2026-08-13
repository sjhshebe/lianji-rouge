import { useRef, useState, type JSX } from "react";
import { EventBridge } from "./bridge/event-bridge.js";
import { LobbyPage } from "./pages/LobbyPage.js";
import { GamePage } from "./pages/GamePage.js";

/**
 * 应用根：持有唯一 EventBridge 实例，在大厅与游戏视图间切换。
 * 会话/大厅/结算在 React（文档 5.4）；网络层由后续任务卡接入。
 *
 * URL 带 `roomCode` 参数（联机邀请）时直接进入游戏页，跳过大厅按钮；
 * 无参数时展示大厅页（本地演示入口）。
 */
export function App(): JSX.Element {
  const bridgeRef = useRef<EventBridge | null>(null);
  if (bridgeRef.current === null) {
    bridgeRef.current = new EventBridge();
  }
  const bridge = bridgeRef.current;

  const [view, setView] = useState<"lobby" | "game">(() =>
    new URLSearchParams(window.location.search).has("roomCode") ? "game" : "lobby",
  );

  if (view === "game") {
    return <GamePage bridge={bridge} />;
  }

  return (
    <div>
      <LobbyPage />
      <div style={{ textAlign: "center", marginTop: -90, position: "relative", zIndex: 1 }}>
        <button
          type="button"
          onClick={() => {
            bridge.emit("game:start", {});
            setView("game");
          }}
          style={{
            padding: "10px 20px",
            fontSize: 16,
            borderRadius: 8,
            border: "none",
            background: "#2ecc71",
            color: "#fff",
            cursor: "pointer",
          }}
        >
          进入演示场景（验证事件桥）
        </button>
      </div>
    </div>
  );
}
