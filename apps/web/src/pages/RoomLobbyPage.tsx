import type { JSX } from "react";
import type { LobbyState } from "../bridge/events.js";
import type { LobbyLocale } from "./LobbyPage.js";
import "./RoomLobbyPage.css";

const TEXT = {
  zh: {
    eyebrow: "私人远征",
    title: "房间大厅",
    soloEyebrow: "单人远征",
    soloTitle: "选择角色",
    soloSubtitle: "确认本次远征使用的角色，然后开始游戏。",
    roomCode: "房间码",
    copy: "复制邀请链接",
    copied: "已复制",
    players: "队伍",
    host: "房主",
    you: "你",
    ready: "已准备",
    waiting: "未准备",
    disconnected: "断线",
    character: "选择角色",
    ranger: "游侠",
    guardian: "守卫",
    readyUp: "准备",
    cancelReady: "取消准备",
    start: "开始游戏",
    soloStart: "开始远征",
    waitingAll: "等待所有玩家准备",
    waitingHost: "等待房主开始",
    leave: "离开房间",
    connected: "已连接到权威服务器",
  },
  en: {
    eyebrow: "PRIVATE EXPEDITION",
    title: "Room lobby",
    soloEyebrow: "SOLO EXPEDITION",
    soloTitle: "Choose character",
    soloSubtitle: "Choose your character for this run, then start the game.",
    roomCode: "Room code",
    copy: "Copy invite link",
    copied: "Copied",
    players: "Squad",
    host: "Host",
    you: "You",
    ready: "Ready",
    waiting: "Not ready",
    disconnected: "Offline",
    character: "Choose character",
    ranger: "Ranger",
    guardian: "Guardian",
    readyUp: "Ready up",
    cancelReady: "Cancel ready",
    start: "Start game",
    soloStart: "Start expedition",
    waitingAll: "Waiting for everyone to ready up",
    waitingHost: "Waiting for the host to start",
    leave: "Leave room",
    connected: "Connected to authoritative server",
  },
} as const;

export function RoomLobbyPage({
  locale,
  state,
  solo = false,
  copied,
  error,
  onCopyInvite,
  onSelectCharacter,
  onToggleReady,
  onStart,
  onLeave,
}: {
  locale: LobbyLocale;
  state: LobbyState;
  solo?: boolean;
  copied: boolean;
  error?: string | null;
  onCopyInvite: () => void;
  onSelectCharacter: (characterId: "ranger" | "guardian") => void;
  onToggleReady: (ready: boolean) => void;
  onStart: () => void;
  onLeave: () => void;
}): JSX.Element {
  const text = TEXT[locale];
  const localPlayer = state.players.find((player) => player.sessionId === state.localSessionId);
  const isHost = state.hostId === state.localSessionId;
  const everyoneReady = state.players.length > 0 && state.players.every((player) => player.ready);

  return (
    <main className={`room-lobby ${solo ? "room-lobby--solo" : ""}`.trim()}>
      <header className="room-lobby__topbar">
        <div className="room-lobby__brand">
          <span>RL</span> RogueLink
        </div>
        <div className="room-lobby__connected">
          <i /> {text.connected}
        </div>
      </header>
      <div className="room-lobby__content">
        <section className="room-lobby__heading">
          <span>{solo ? text.soloEyebrow : text.eyebrow}</span>
          <h1>{solo ? text.soloTitle : text.title}</h1>
          {solo ? (
            <p className="room-lobby__solo-subtitle">{text.soloSubtitle}</p>
          ) : (
            <div className="room-lobby__code">
              <small>{text.roomCode}</small>
              <strong>{state.code || "------"}</strong>
              <button type="button" onClick={onCopyInvite}>
                {copied ? text.copied : text.copy}
              </button>
            </div>
          )}
        </section>

        <section className="room-lobby__body">
          {!solo && (
            <div className="room-lobby__squad">
              <h2>
                {text.players} <span>{state.players.length}/4</span>
              </h2>
              <div className="room-lobby__players">
                {state.players.map((player, index) => (
                  <article className="room-player" key={player.sessionId}>
                    <div className="room-player__index">{String(index + 1).padStart(2, "0")}</div>
                    <img
                      src={`/assets/top-down-shooter/sprite_player_${player.characterId === "guardian" ? "guardian" : "ranger"}.png`}
                      alt=""
                    />
                    <div className="room-player__identity">
                      <strong>{player.displayName}</strong>
                      <span>
                        {player.sessionId === state.hostId && text.host}
                        {player.sessionId === state.hostId &&
                          player.sessionId === state.localSessionId &&
                          " · "}
                        {player.sessionId === state.localSessionId && text.you}
                      </span>
                    </div>
                    <span className={`room-player__status ${player.ready ? "is-ready" : ""}`}>
                      {!player.connected
                        ? text.disconnected
                        : player.ready
                          ? text.ready
                          : text.waiting}
                    </span>
                  </article>
                ))}
                {Array.from({ length: Math.max(0, 4 - state.players.length) }, (_, index) => (
                  <div className="room-player room-player--empty" key={`empty-${index}`}>
                    <div className="room-player__index">
                      {String(state.players.length + index + 1).padStart(2, "0")}
                    </div>
                    <span>+</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <aside className="room-lobby__controls">
            <h2>{text.character}</h2>
            <div className="room-lobby__characters" role="group" aria-label={text.character}>
              {(["ranger", "guardian"] as const).map((character) => (
                <button
                  type="button"
                  key={character}
                  className={localPlayer?.characterId === character ? "is-active" : ""}
                  onClick={() => onSelectCharacter(character)}
                  disabled={localPlayer?.ready}
                >
                  <img src={`/assets/top-down-shooter/sprite_player_${character}.png`} alt="" />
                  <span>{text[character]}</span>
                </button>
              ))}
            </div>
            {!solo && (
              <button
                className="room-lobby__ready"
                type="button"
                onClick={() => onToggleReady(!localPlayer?.ready)}
              >
                {localPlayer?.ready ? text.cancelReady : text.readyUp}
              </button>
            )}
            {solo ? (
              <button className="room-lobby__start" type="button" onClick={onStart}>
                {text.soloStart}
              </button>
            ) : isHost ? (
              <button
                className="room-lobby__start"
                type="button"
                onClick={onStart}
                disabled={!everyoneReady}
              >
                {everyoneReady ? text.start : text.waitingAll}
              </button>
            ) : (
              <p className="room-lobby__waiting">
                {everyoneReady ? text.waitingHost : text.waitingAll}
              </p>
            )}
            {error && (
              <p className="room-lobby__error" role="alert">
                {error}
              </p>
            )}
            <button className="room-lobby__leave" type="button" onClick={onLeave}>
              {text.leave}
            </button>
          </aside>
        </section>
      </div>
    </main>
  );
}
