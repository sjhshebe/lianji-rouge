import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { EventBridge } from "./bridge/event-bridge.js";
import type { LobbyState } from "./bridge/events.js";
import { clearReconnectState, loadReconnectState } from "./net/reconnect-storage.js";
import {
  LobbyApiError,
  createRoom,
  ensureGuestSession,
  getRoomInfo,
  reserveSeat,
} from "./net/lobby-api.js";
import { createNetworkClient, type NetworkClient } from "./net/network.js";
import {
  LobbyPage,
  type LobbyLocale,
  type LobbyQuality,
  type LobbySettings,
  type LobbyView,
} from "./pages/LobbyPage.js";
import { RoomLobbyPage } from "./pages/RoomLobbyPage.js";
import { GamePage } from "./pages/GamePage.js";

type AppView = "lobby" | "room" | "game";
const LOCALE_KEY = "roguelink.locale";
const NICKNAME_KEY = "roguelink.nickname";
const SETTINGS_KEY = "roguelink.settings";

const DEFAULT_SETTINGS: LobbySettings = {
  masterVolume: 80,
  musicVolume: 65,
  sfxVolume: 85,
  quality: "high",
  fullscreen: false,
  screenShake: true,
  damageNumbers: true,
};

function readStorage<T>(key: string, fallback: T, validate: (value: unknown) => value is T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw !== null) {
      const value: unknown = JSON.parse(raw);
      if (validate(value)) return value;
    }
  } catch {
    // Storage can be disabled in private browsing; defaults remain usable.
  }
  return fallback;
}

function isLocale(value: unknown): value is LobbyLocale {
  return value === "zh" || value === "en";
}

function isSettings(value: unknown): value is LobbySettings {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<LobbySettings>;
  return (
    typeof candidate.masterVolume === "number" &&
    typeof candidate.musicVolume === "number" &&
    typeof candidate.sfxVolume === "number" &&
    ["low", "medium", "high"].includes(candidate.quality as LobbyQuality) &&
    typeof candidate.fullscreen === "boolean" &&
    typeof candidate.screenShake === "boolean" &&
    typeof candidate.damageNumbers === "boolean"
  );
}

function normalizeRoomCode(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^23456789ABCDEFGHJKLMNPQRSTUVWXYZ]/g, "")
    .slice(0, 8);
}

function readInvite(): string {
  if (typeof window === "undefined") return "";
  const url = new URL(window.location.href);
  const code = normalizeRoomCode(url.searchParams.get("roomCode") ?? "");
  // Seat credentials are single-use secrets. Never retain them in browser history.
  if (url.searchParams.has("seatToken")) {
    url.searchParams.delete("seatToken");
    window.history.replaceState({}, "", url);
  }
  return code;
}

function saveStorage(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Settings are best-effort when storage is unavailable.
  }
}

function displayError(error: unknown, locale: LobbyLocale): string {
  const code =
    error instanceof LobbyApiError
      ? error.code
      : typeof error === "object" && error !== null && "code" in error
        ? String(error.code)
        : "";
  const messages: Record<string, [string, string]> = {
    SESSION_EXPIRED: ["会话已过期，请重试。", "Your session expired. Please try again."],
    ROOM_NOT_FOUND: ["房间不存在或已关闭。", "That room does not exist or is closed."],
    ROOM_FULL: ["房间已满。", "That room is full."],
    GAME_ALREADY_STARTED: ["对局已经开始，无法加入。", "The game has already started."],
    INVALID_REQUEST: [
      "请求无效，请检查输入后重试。",
      "The request was invalid. Check your input and try again.",
    ],
  };
  if (messages[code]) return messages[code][locale === "zh" ? 0 : 1];
  return locale === "zh" ? "连接失败，请稍后重试。" : "Connection failed. Please try again.";
}

function isGamePhase(phase: LobbyState["phase"]): boolean {
  return phase === "LOADING" || phase === "IN_GAME" || phase === "SETTLING";
}

/** Root application state machine: menu -> authoritative room lobby -> game. */
export function App(): JSX.Element {
  const bridgeRef = useRef<EventBridge | null>(null);
  if (bridgeRef.current === null) bridgeRef.current = new EventBridge();
  const bridge = bridgeRef.current;
  const networkRef = useRef<NetworkClient | null>(null);

  const [inviteRoomCode, setInviteRoomCode] = useState(readInvite);
  const [lobbyView, setLobbyView] = useState<LobbyView>(() => (inviteRoomCode ? "join" : "home"));
  const [appView, setAppView] = useState<AppView>("lobby");
  const [roomState, setRoomState] = useState<LobbyState | null>(null);
  const [soloMode, setSoloMode] = useState(false);
  const [locale, setLocale] = useState<LobbyLocale>(() => readStorage(LOCALE_KEY, "zh", isLocale));
  const [nickname, setNickname] = useState(() => {
    try {
      return window.localStorage.getItem(NICKNAME_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [settings, setSettings] = useState<LobbySettings>(() =>
    readStorage(SETTINGS_KEY, DEFAULT_SETTINGS, isSettings),
  );
  const [roomCode, setRoomCode] = useState(inviteRoomCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const localeRef = useRef(locale);

  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);

  const resetUrl = useCallback((): void => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.delete("roomCode");
    url.searchParams.delete("seatToken");
    window.history.replaceState({}, "", url);
  }, []);

  useEffect(() => {
    saveStorage(LOCALE_KEY, locale);
  }, [locale]);

  useEffect(() => {
    try {
      if (nickname) window.localStorage.setItem(NICKNAME_KEY, nickname);
      else window.localStorage.removeItem(NICKNAME_KEY);
    } catch {
      // Nickname persistence is optional when storage is unavailable.
    }
  }, [nickname]);

  useEffect(() => {
    const offLobby = bridge.on("net:lobby_state", (next) => {
      setRoomState(next);
      setError(null);
    });
    const offConnected = bridge.on("net:connected", () => setError(null));
    const offDisconnected = bridge.on("net:disconnected", ({ reason }) => {
      setError(
        reason || (localeRef.current === "zh" ? "服务器连接已断开。" : "Disconnected from server."),
      );
    });
    const offCommandError = bridge.on("net:command_error", (commandError) => {
      setError(displayError(commandError, localeRef.current));
    });
    const offRestart = bridge.on("game:restart", () => {
      networkRef.current?.leave();
      networkRef.current = null;
      clearReconnectState();
      setRoomState(null);
      setSoloMode(false);
      setAppView("lobby");
      setLobbyView("home");
      setRoomCode("");
      setInviteRoomCode("");
      setError(null);
      resetUrl();
    });
    return () => {
      offLobby();
      offConnected();
      offDisconnected();
      offCommandError();
      offRestart();
    };
  }, [bridge, resetUrl]);

  useEffect(() => {
    // An invitation is public input and never authorizes a connection. Automatic
    // recovery is limited to a private reconnection token already held by this tab.
    if (inviteRoomCode) return;
    const stored = loadReconnectState();
    if (!stored || networkRef.current) return;

    let cancelled = false;
    const network = createNetworkClient({ bridge });
    networkRef.current = network;
    setBusy(true);
    setAppView("room");
    void network
      .tryReconnect(stored.roomCode)
      .then((reconnected) => {
        if (cancelled) return;
        if (!reconnected) {
          if (networkRef.current === network) networkRef.current = null;
          setAppView("lobby");
        }
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });

    return () => {
      cancelled = true;
      network.leave();
      if (networkRef.current === network) networkRef.current = null;
    };
  }, [bridge, inviteRoomCode]);

  const leaveRoom = useCallback((): void => {
    networkRef.current?.leave();
    networkRef.current = null;
    clearReconnectState();
    setRoomState(null);
    setSoloMode(false);
    setAppView("lobby");
    setLobbyView("home");
    setRoomCode("");
    setInviteRoomCode("");
    setError(null);
    resetUrl();
  }, [resetUrl]);

  useEffect(() => {
    if (!roomState) return;
    if (roomState.phase === "CLOSED") {
      leaveRoom();
      return;
    }
    if (appView === "room" && isGamePhase(roomState.phase)) setAppView("game");
    if (appView === "game" && roomState.phase === "LOBBY") setAppView("room");
  }, [appView, leaveRoom, roomState]);

  const beginNetworkRoom = useCallback(
    async (join: (network: NetworkClient) => Promise<void>): Promise<void> => {
      if (networkRef.current) return;
      setBusy(true);
      setError(null);
      const network = createNetworkClient({ bridge });
      networkRef.current = network;
      setRoomState(null);
      setAppView("room");
      try {
        await join(network);
      } catch (err: unknown) {
        network.leave();
        if (networkRef.current === network) networkRef.current = null;
        setRoomState(null);
        setSoloMode(false);
        setAppView("lobby");
        setError(displayError(err, locale));
      } finally {
        setBusy(false);
      }
    },
    [bridge, locale],
  );

  const handleSolo = useCallback(
    (name: string): void => {
      const trimmed = name.trim();
      setNickname(trimmed);
      setSoloMode(true);
      void beginNetworkRoom(async (network) => {
        await network.joinSolo(trimmed);
      });
    },
    [beginNetworkRoom],
  );

  const handleCreateRoom = useCallback(
    ({ nickname: name }: { nickname: string }): void => {
      const trimmed = name.trim();
      setNickname(trimmed);
      setSoloMode(false);
      void beginNetworkRoom(async (network) => {
        await ensureGuestSession(trimmed);
        const created = await createRoom();
        const reservation = await reserveSeat(created.code);
        setRoomCode(created.code);
        await network.join(created.code, reservation.reservationToken);
      });
    },
    [beginNetworkRoom],
  );

  const handleJoinRoom = useCallback(
    ({ roomCode: code, nickname: name }: { roomCode: string; nickname: string }): void => {
      const normalized = normalizeRoomCode(code);
      const trimmed = name.trim();
      setNickname(trimmed);
      setSoloMode(false);
      void beginNetworkRoom(async (network) => {
        const info = await getRoomInfo(normalized);
        if (info.phase !== "LOBBY")
          throw new LobbyApiError("GAME_ALREADY_STARTED", "room started", 409);
        await ensureGuestSession(trimmed);
        const reservation = await reserveSeat(normalized);
        setRoomCode(normalized);
        await network.join(normalized, reservation.reservationToken);
      });
    },
    [beginNetworkRoom],
  );

  const saveSettings = useCallback(
    (next: LobbySettings): void => {
      setSettings(next);
      saveStorage(SETTINGS_KEY, next);
      bridge.emit("fx:settings", {
        screenShake: next.screenShake,
        damageNumbers: next.damageNumbers,
      });
      if (next.fullscreen && document.documentElement.requestFullscreen) {
        void document.documentElement.requestFullscreen().catch(() => undefined);
      } else if (!next.fullscreen && document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
      setLobbyView("home");
    },
    [bridge],
  );

  const selectCharacter = useCallback((characterId: "ranger" | "guardian"): void => {
    networkRef.current?.selectCharacter(characterId);
  }, []);

  const toggleReady = useCallback((ready: boolean): void => {
    networkRef.current?.setReady(ready);
  }, []);

  const startRoom = useCallback((): void => {
    networkRef.current?.startGame();
  }, []);

  const startSoloRoom = useCallback((): void => {
    networkRef.current?.setReady(true);
    networkRef.current?.startGame();
  }, []);

  if (appView === "game" && networkRef.current) {
    return <GamePage bridge={bridge} network={networkRef.current} settings={settings} />;
  }

  if (appView === "room" && roomState && networkRef.current) {
    return (
      <RoomLobbyPage
        locale={locale}
        state={roomState}
        solo={soloMode}
        copied={inviteCopied}
        error={error}
        onCopyInvite={() => {
          const url = new URL(window.location.href);
          url.searchParams.set("roomCode", roomState.code);
          const clipboard = navigator.clipboard;
          if (!clipboard) {
            setError(
              locale === "zh"
                ? "浏览器不支持复制，请手动复制地址。"
                : "Copy is unavailable. Copy the URL manually.",
            );
            return;
          }
          void clipboard
            .writeText(url.toString())
            .then(() => {
              setInviteCopied(true);
              window.setTimeout(() => setInviteCopied(false), 1800);
            })
            .catch(() => {
              setError(
                locale === "zh"
                  ? "复制失败，请手动复制地址。"
                  : "Copy failed. Copy the URL manually.",
              );
            });
        }}
        onSelectCharacter={selectCharacter}
        onToggleReady={toggleReady}
        onStart={soloMode ? startSoloRoom : startRoom}
        onLeave={leaveRoom}
      />
    );
  }

  return (
    <LobbyPage
      view={lobbyView}
      locale={locale}
      initialRoomCode={inviteRoomCode}
      roomCode={roomCode}
      nickname={nickname}
      busy={busy}
      error={error}
      settings={settings}
      onViewChange={setLobbyView}
      onLocaleChange={setLocale}
      onRoomCodeChange={setRoomCode}
      onNicknameChange={setNickname}
      onStart={() => setLobbyView("mode")}
      onSolo={handleSolo}
      onMultiplayer={() => setLobbyView("multiplayer")}
      onCreateRoom={handleCreateRoom}
      onJoinRoom={handleJoinRoom}
      onSettings={() => setLobbyView("settings")}
      onSaveSettings={saveSettings}
    />
  );
}
