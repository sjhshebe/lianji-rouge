import { createServer } from "node:http";
import { PrismaClient } from "@prisma/client";
import { createApp } from "./app.ts";
import { createGameServer } from "./game-server.ts";
import { PrismaAuthStore } from "./auth/prisma-store.ts";
import { PrismaRunStore } from "./rooms/run-store.ts";
import { SeatRegistry } from "./rooms/seat-registry.ts";
import { loadConfig } from "./config.ts";
import { createLogger } from "./logger.ts";

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.nodeEnv);
  let prisma: PrismaClient | undefined;

  if (config.databaseUrl) {
    prisma = new PrismaClient();
  } else {
    logger.warn("DATABASE_URL 未配置，认证/房间 REST 接口（/api/v1/sessions|me|rooms）不可用");
  }

  const seatRegistry = new SeatRegistry();
  const gameHandle = createGameServer({ seatRegistry });
  const { gameServer, transport } = gameHandle;
  const app = createApp(
    prisma
      ? {
          logger,
          metrics: gameHandle.metrics,
          auth: {
            store: new PrismaAuthStore(prisma),
            cookieName: config.sessionCookieName,
            sessionTtlDays: config.sessionTtlDays,
            secureCookie: config.nodeEnv === "production",
            allowedOrigins: config.allowedOrigins,
          },
          rooms: {
            seatRegistry,
            session: {
              store: new PrismaAuthStore(prisma),
              cookieName: config.sessionCookieName,
            },
            createMatchRoomInstance: gameHandle.createMatchRoomInstance,
            runStore: new PrismaRunStore(prisma),
          },
        }
      : { logger, metrics: gameHandle.metrics },
  );

  // Colyseus WebSocket 与 REST 共用同一 HTTP 服务（文档 6：REST 与房间同进程）
  const server = createServer(app);
  await gameServer.attach({ transport });
  transport.attachToServer(server);

  server.listen(config.port, config.host, () => {
    logger.info(
      { host: config.host, port: config.port, env: config.nodeEnv },
      "game-server listening",
    );
  });

  function shutdown(signal: NodeJS.Signals): void {
    logger.info({ signal }, "shutting down");
    server.close(() => {
      void (async () => {
        if (prisma) {
          await prisma.$disconnect();
        }
        logger.info("game-server closed");
        process.exit(0);
      })();
    });
    // 兜底：5 秒后强制退出，避免挂起的连接阻塞容器停止
    setTimeout(() => process.exit(1), 5_000).unref();
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

void main().catch((err) => {
  console.error("[game-server] failed to start", err);
  process.exit(1);
});
