import { matchMaker, Server } from "@colyseus/core";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { MatchRoom } from "./rooms/match-room.ts";
import type { SeatRegistry } from "./rooms/seat-registry.ts";

export interface GameServerDeps {
  seatRegistry: SeatRegistry;
  idleTimeoutMs?: number;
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
      maxPlayers: input.maxPlayers,
      seatRegistry: deps.seatRegistry,
      idleTimeoutMs: deps.idleTimeoutMs,
    });
  };

  return { gameServer, transport, createMatchRoomInstance };
}
