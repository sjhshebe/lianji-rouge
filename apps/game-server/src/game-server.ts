import { matchMaker, Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { MatchRoom } from "./rooms/match-room.ts";
import type { SeatRegistry } from "./rooms/seat-registry.ts";
import type { RunStore } from "./rooms/run-store.ts";

export interface GameServerDeps {
  seatRegistry: SeatRegistry;
  idleTimeoutMs?: number;
  /** M4-01 对局持久化存储（传入则房间结算写入数据库；缺省内存实现）。 */
  runStore?: RunStore;
}

export interface GameServerHandle {
  gameServer: Server;
  transport: WebSocketTransport;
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
    });
  };

  return { gameServer, transport, createMatchRoomInstance };
}
