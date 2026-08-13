import { useState, type JSX } from "react";

/**
 * 大厅占位页（文档 5.4：会话/大厅/结算在 React 层）。
 * 仅 UI 骨架：房间码输入与按钮。创建/加入房间的联机逻辑随后续任务卡接入。
 */
export function LobbyPage(): JSX.Element {
  const [roomCode, setRoomCode] = useState("");

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 20,
        fontFamily: "system-ui, sans-serif",
        background: "#14161a",
        color: "#e8e8e8",
      }}
    >
      <h1 style={{ margin: 0, fontSize: 40 }}>RogueLink</h1>
      <p style={{ margin: 0, opacity: 0.75 }}>2D 俯视角多人合作肉鸽（大厅骨架）</p>

      <div style={{ display: "flex", gap: 12 }}>
        <input
          value={roomCode}
          onChange={(e) => setRoomCode(e.target.value.toUpperCase().slice(0, 8))}
          placeholder="输入房间码加入"
          aria-label="房间码"
          style={{
            padding: "10px 14px",
            fontSize: 16,
            borderRadius: 8,
            border: "1px solid #2a3040",
            background: "#181c26",
            color: "#e8e8e8",
            textTransform: "uppercase",
            letterSpacing: 2,
          }}
        />
        <button
          type="button"
          disabled={roomCode.length < 4}
          style={{
            padding: "10px 20px",
            fontSize: 16,
            borderRadius: 8,
            border: "none",
            background: roomCode.length >= 4 ? "#3498db" : "#3a4250",
            color: "#fff",
            cursor: roomCode.length >= 4 ? "pointer" : "not-allowed",
          }}
        >
          加入房间
        </button>
      </div>
      <p style={{ margin: 0, opacity: 0.5, fontSize: 13 }}>
        联机流程接入前的占位界面；下方演示按钮用于验证 React/Phaser 事件桥。
      </p>
    </div>
  );
}
