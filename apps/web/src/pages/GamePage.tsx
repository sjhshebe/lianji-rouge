import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { CONTENT_VERSION } from "@roguelink/content-schema/version";
import type { EventBridge } from "../bridge/event-bridge.js";
import { HUD } from "../components/HUD.js";
import { LatencyBadge } from "../components/LatencyBadge.js";
import { ResultOverlay } from "../components/ResultOverlay.js";
import { UpgradeModal } from "../components/UpgradeModal.js";
import { GameCanvas } from "../game/GameCanvas.js";
import type { NetworkClient } from "../net/network.js";
import type { LobbySettings } from "./LobbyPage.js";

/**
 * 游戏视图只负责 Phaser/HUD 与已经由 App 建立的网络连接。
 * 建房、预约座位、加入和大厅状态都属于 App；URL 绝不再驱动连接。
 */
export function GamePage({
  bridge,
  network,
  settings,
}: {
  bridge: EventBridge;
  network: NetworkClient;
  settings: LobbySettings;
}): JSX.Element {
  const [netError, setNetError] = useState<string | null>(null);
  const loadedRef = useRef(false);

  useEffect(() => {
    const offNetError = bridge.on("net:disconnected", ({ reason }) => {
      setNetError(reason || "无法连接到服务器");
    });
    const offConnected = bridge.on("net:connected", () => setNetError(null));
    const offReconnected = bridge.on("net:reconnected", () => setNetError(null));
    return () => {
      offNetError();
      offConnected();
      offReconnected();
    };
  }, [bridge]);

  useEffect(() => {
    const offSendInput = bridge.on("net:send_input", (frame) => {
      network.sendInput(frame);
    });
    const offActiveSkill = bridge.on("game:active_skill", () => {
      network.triggerActiveSkill();
    });
    const offInteract = bridge.on("game:interact", () => {
      const sid = network.sessionId;
      if (sid) network.interact(sid);
    });
    return () => {
      offSendInput();
      offActiveSkill();
      offInteract();
    };
  }, [bridge, network]);

  const handleWorldReady = useCallback((): void => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    const sessionId = network.sessionId;
    if (sessionId) bridge.emit("net:connected", { sessionId });
    bridge.emit("fx:settings", {
      screenShake: settings.screenShake,
      damageNumbers: settings.damageNumbers,
    });
    network.sendLoaded(CONTENT_VERSION);
  }, [bridge, network, settings.damageNumbers, settings.screenShake]);

  return (
    <div
      style={{ minHeight: "100vh", background: "#10131c", padding: 12, boxSizing: "border-box" }}
    >
      <GameCanvas bridge={bridge} onWorldReady={handleWorldReady} />
      <HUD bridge={bridge} />
      <LatencyBadge bridge={bridge} />
      <UpgradeModal
        bridge={bridge}
        chooseUpgrade={(commandId, optionId) => {
          network.chooseUpgrade(commandId, optionId);
        }}
      />
      <ResultOverlay bridge={bridge} />
      {netError && (
        <div
          data-testid="net-error"
          role="alert"
          style={{
            position: "fixed",
            bottom: 12,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 101,
            padding: "8px 16px",
            background: "rgba(192, 57, 43, 0.95)",
            border: "1px solid #c0392b",
            borderRadius: 8,
            fontFamily: "system-ui, sans-serif",
            fontSize: 14,
            color: "#fff",
          }}
        >
          联机失败：{netError}
        </div>
      )}
    </div>
  );
}
