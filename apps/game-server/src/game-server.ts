import { matchMaker, Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { MatchRoom } from "./rooms/match-room.ts";
import type { SeatRegistry } from "./rooms/seat-registry.ts";
import type { RunStore } from "./rooms/run-store.ts";
import { createMetricsRegistry, type MetricsRegistry } from "./metrics.ts";

export interface GameServerDeps {
  seatRegistry: SeatRegistry;
  idleTimeoutMs?: number;
  /** M4-01 对局持久化存储（传入则房间结算写入数据库；缺省内存实现）。 */
  runStore?: RunStore;
  /** M4-02 运行指标（传入则复用；缺省创建并随服务器生命周期管理）。 */
  metrics?: MetricsRegistry;
}

export interface GameServerHandle {
  gameServer: Server;
  transport: WebSocketTransport;
  /** 运行指标注册表（供 /health/metrics 暴露）。 */
  metrics: MetricsRegistry;
  /** REST 建房时创建对应 Colyseus 房间实例（房间码作为 roomId）。 */
  createMatchRoomInstance(input: { code: string; maxPlayers: number }): Promise<void>;
}

/**
 * 创建 Colyseus 游戏服务器（MVP 单进程单实例，文档 14.4）。
 * 房间类型名 "lobby"：客户端经房间码（matchMaker.joinById）加入。
 */
export function createGameServer(deps: GameServerDeps): GameServerHandle {
  const transport = new WebSocketTransport();
  const gameServer = new Server({ transport });
  const metrics = deps.metrics ?? createMetricsRegistry();
  // 事件循环延迟采样（文档 12.2；内存开销极小，10s 一次）
  metrics.startSampling(10_000);
  // 连接数统计：查询房间汇总客户端（文档 12.2 连接数；unref 不阻塞进程退出）
  const clientCounter = setInterval(() => {
    void matchMaker
      .query({ roomName: "lobby" })
      .then((rooms) => {
        // matchMaker.query 返回房间查询结果，clients 为客户端数量
        let total = 0;
        for (const room of rooms) {
          total += (room.clients as unknown as number) ?? 0;
        }
        metrics.setClients(total);
      })
      .catch(() => undefined);
  }, 10_000);
  clientCounter.unref?.();

  gameServer.define("lobby", MatchRoom);

  const createMatchRoomInstance = async (input: {
    code: string;
    maxPlayers: number;
  }): Promise<void> => {
    await matchMaker.createRoom("lobby", {
      code: input.code,
      privateRoom: true,
      maxPlayers: input.maxPlayers,
      seatRegistry: deps.seatRegistry,
      idleTimeoutMs: deps.idleTimeoutMs,
      runStore: deps.runStore,
      metrics,
    });
  };

  return { gameServer, transport, metrics, createMatchRoomInstance };
}
