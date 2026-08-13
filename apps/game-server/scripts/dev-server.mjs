/**
 * 本地联机预览服务器（内存认证，无需 PostgreSQL）。
 *
 * 与 index.ts 不同的仅是认证存储：用 InMemoryAuthStore 替代 Prisma，
 * 便于不配数据库就能体验建房/入房/战斗全流程。
 *
 * 用法：node apps/game-server/scripts/dev-server.mjs
 */
import { createServer } from "node:http";
import { createApp } from "../dist/app.js";
import { createGameServer } from "../dist/game-server.js";
import { SeatRegistry } from "../dist/rooms/seat-registry.js";
import { InMemoryAuthStore } from "../dist/auth/in-memory-store.js";

const PORT = Number(process.env.GAME_SERVER_PORT ?? 3000);
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN ?? "http://localhost:5173";

const seatRegistry = new SeatRegistry();
const store = new InMemoryAuthStore();
const gameHandle = createGameServer({ seatRegistry });
const app = createApp({
  corsOrigins: [ALLOWED_ORIGIN],
  auth: {
    store,
    cookieName: "dev_session",
    sessionTtlDays: 1,
    secureCookie: false,
    allowedOrigins: [ALLOWED_ORIGIN],
  },
  rooms: {
    seatRegistry,
    session: { store, cookieName: "dev_session" },
    createMatchRoomInstance: gameHandle.createMatchRoomInstance,
  },
});
const server = createServer(app);
await gameHandle.gameServer.attach({ transport: gameHandle.transport });
gameHandle.transport.attachToServer(server);
server.listen(PORT, "0.0.0.0", () => {
  console.log(`[dev-server] http://127.0.0.1:${PORT}（内存认证，允许 Origin=${ALLOWED_ORIGIN}）`);
});
