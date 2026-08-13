import { useEffect, useRef, useState, type JSX } from "react";
import { EventBridge } from "./bridge/event-bridge.js";
import { LobbyPage } from "./pages/LobbyPage.js";
import { GamePage } from "./pages/GamePage.js";

/**
 * 应用根：持有唯一 EventBridge 实例，在大厅与游戏视图间切换。
 * 会话/大厅/结算在 React（文档 5.4）；网络层由后续任务卡接入。
 *
 * URL 带 `roomCode` 参数（联机邀请）时直接进入游戏页，跳过大厅按钮；
 * 无参数时展示大厅页（本地演示入口）。
 *
 * M3-02：结算页"再来一局"（game:restart）→ 清理房间参数并返回大厅，
 * 由玩家重新建房开启下一局（文档 4.1 结算页：再来一局）。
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

  // 结算页"再来一局"：清理房间参数并返回大厅（view 变化时重订阅，防止被 GamePage 卸载的 clear 清掉）
  useEffect(() => {
    const offRestart = bridge.on("game:restart", () => {
      const url = new URL(window.location.href);
      url.searchParams.delete("roomCode");
      url.searchParams.delete("seatToken");
      window.history.replaceState({}, "", url);
      setView("lobby");
    });
    return offRestart;
  }, [bridge, view]);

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
