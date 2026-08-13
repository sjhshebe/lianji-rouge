import { useEffect, useRef, useState, type JSX } from "react";
import type { EventBridge } from "../bridge/event-bridge.js";
import { HUD } from "../components/HUD.js";
import { LatencyBadge } from "../components/LatencyBadge.js";
import { ResultOverlay } from "../components/ResultOverlay.js";
import { UpgradeModal } from "../components/UpgradeModal.js";
import { GameCanvas } from "../game/GameCanvas.js";
import { createNetworkClient, type NetworkClient } from "../net/network.js";

/**
 * 游戏页（文档 5.4）：挂载 Phaser 渲染层与 HUD。
 * - 卸载时清空事件桥全部订阅（与场景销毁协同，杜绝残留监听）；
 * - M1-07 起持有网络层：URL 携带 roomCode+seatToken 时联机（预测/插值模式），
 *   否则离线演示模式（WorldScene 内部自动切换）；
 * - 联机失败时展示错误条，避免误以为离线模式就是游戏本身。
 */
export function GamePage({ bridge }: { bridge: EventBridge }): JSX.Element {
  const netRef = useRef<NetworkClient | null>(null);
  const [netError, setNetError] = useState<string | null>(null);

  useEffect(() => {
    // 联机失败提示（join/tryReconnect 失败时由网络层广播）
    const offNetError = bridge.on("net:disconnected", ({ reason }) => {
      setNetError(reason || "无法连接到服务器");
    });
    return offNetError;
  }, [bridge]);

  useEffect(() => {
    // 可选联机：?roomCode=XXXXXX（刷新后凭 sessionStorage 令牌重连）或 ?roomCode=XXXXXX&seatToken=xxx（首次加入）
    const params = new URLSearchParams(window.location.search);
    const roomCode = params.get("roomCode");
    const seatToken = params.get("seatToken");
    if (roomCode) {
      const net = createNetworkClient({ bridge });
      netRef.current = net;

      // 网络层转发场景输入帧
      const offSendInput = bridge.on("net:send_input", (frame) => {
        net.sendInput(frame);
      });
      // M3 主动技能（Space）
      const offActiveSkill = bridge.on("game:active_skill", () => {
        net.triggerActiveSkill();
      });
      // M3 交互（E，救援最近的倒地队友——简单实现：找快照中倒地玩家）
      const offInteract = bridge.on("game:interact", () => {
        // 救援目标由服务端在 game.interact 中校验；客户端先发本地 sessionId 为占位，
        // 服务端交互逻辑根据 targetId 判断。此处简化：targetId 用本地 sessionId 表示"就近交互"，
        // 服务端在 IN_GAME 阶段对倒地队友进行救援判定。
        const sid = net.sessionId;
        if (sid) {
          net.interact(sid);
        }
      });
      void (async () => {
        // 1. 优先令牌重连（页面刷新恢复，任务卡 M1-08）。
        //    对局状态由服务端 schema 重建，仅补发 loaded 以推进 LOADING→IN_GAME。
        if (await net.tryReconnect(roomCode)) {
          net.sendLoaded(1);
          return;
        }
        // 2. 回退：座位凭证加入（首次进入，演示流自动 ready/start/loaded）；失败保持离线演示
        if (seatToken) {
          try {
            await net.join(roomCode, seatToken);
            net.setReady(true);
            net.startGame();
            net.sendLoaded(1);
          } catch (err: unknown) {
            console.error("[net] join failed", err);
            bridge.emit("net:disconnected", { reason: String(err) });
          }
        }
      })();

      return () => {
        offSendInput();
        offActiveSkill();
        offInteract();
        net.leave();
        bridge.clear();
      };
    }
    return () => {
      bridge.clear();
    };
  }, [bridge]);

  return (
    <div
      style={{ minHeight: "100vh", background: "#10131c", padding: 12, boxSizing: "border-box" }}
    >
      <GameCanvas bridge={bridge} />
      <HUD bridge={bridge} />
      <LatencyBadge bridge={bridge} />
      {/* 回调每次读取最新 netRef（net 在 effect 中才赋值，直接传 netRef.current 恒为 null） */}
      <UpgradeModal
        bridge={bridge}
        chooseUpgrade={(commandId, optionId) => {
          netRef.current?.chooseUpgrade(commandId, optionId);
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
          ⚠ 联机失败：{netError}（当前为离线演示，仅可移动）
        </div>
      )}
    </div>
  );
}
