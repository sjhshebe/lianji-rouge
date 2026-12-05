import { randomUUID } from "node:crypto";
import express, {
  Router,
  type Express,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { matchMaker } from "@colyseus/core";
import { createAuthRouter } from "./auth/routes.ts";
import { createRoomRouter } from "./rooms/routes.ts";
import { SeatRegistry } from "./rooms/seat-registry.ts";
import type { SessionDeps } from "./auth/session.ts";
import { originGuard } from "./auth/origin.ts";
import { securityHeaders } from "./auth/security.ts";
import type { AuthStore } from "./auth/store.ts";
import {
  createRateLimitMiddleware,
  startPruning,
  type MemoryRateLimiter,
} from "./auth/rate-limit.ts";
import type { AppLogger } from "./logger.ts";
import type { RunStore } from "./rooms/run-store.ts";
import type { MetricsRegistry } from "./metrics.ts";

/** 健康检查项结果。后续任务卡在此追加数据库、迁移等检查。 */
export interface HealthCheck {
  name: string;
  status: "ok" | "degraded" | "failed";
  detail?: string;
}

/** 认证路由依赖（可选：未配置时认证接口不可用）。 */
export interface AuthDeps {
  store: AuthStore;
  cookieName: string;
  sessionTtlDays: number;
  secureCookie: boolean;
  allowedOrigins: string[];
}

/** 房间 REST 接口依赖。 */
export interface RoomDeps {
  seatRegistry: SeatRegistry;
  session: SessionDeps;
  createMatchRoomInstance: (input: { code: string; maxPlayers: number }) => Promise<void>;
  /** M4-01 对局持久化存储（传入则房间结算写入数据库；缺省内存实现）。 */
  runStore?: RunStore;
}

/** 可注入的依赖，便于测试与后续扩展。 */
export interface AppDeps {
  checks?: () => HealthCheck[];
  logger?: Pick<Console, "info" | "warn" | "error"> | AppLogger;
  auth?: AuthDeps;
  rooms?: RoomDeps;
  /**
   * 允许跨源访问的来源列表（仅本地开发/分域部署时传入）。
   * 生产默认同源部署（Caddy 代理），不传即不输出 CORS 头（文档 11.1 同源原则）。
   * 传入后：匹配的 Origin 被允许、OPTIONS 预检直接放行。
   */
  corsOrigins?: string[];
  /**
   * M4-01 限流：传入自定义 limiter 可覆盖默认规则；不传则启用默认（REST/建房分级）。
   * 传 null 关闭限流（测试环境常用）。
   */
  rateLimiter?: MemoryRateLimiter | null;
  /** M4-02 运行指标（暴露 /health/metrics；缺省不启用该端点）。 */
  metrics?: MetricsRegistry;
}

/** CORS 预检允许的请求头（配合 Cookie 鉴权，见文档 11.1）。 */
const CORS_ALLOW_HEADERS = "content-type, origin, cookie";

/** 开发 CORS 中间件：仅当 Origin 在白名单时输出 CORS 头并放行预检。 */
function corsMiddleware(origins: readonly string[]): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (typeof origin === "string" && origins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", CORS_ALLOW_HEADERS);
      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }
    }
    next();
  };
}

/**
 * 创建 Express 应用（不监听端口，便于测试）。
 * REST API 前缀 /api/v1；/health/* 为存活与就绪检查。
 */
export function createApp(deps: AppDeps = {}): Express {
  const { checks = () => [], logger = console } = deps;
  const app = express();

  // 不泄露框架信息
  app.disable("x-powered-by");

  // 安全响应头（文档 11.1；M4-01 含 CSP/HSTS）
  app.use(securityHeaders);
  // 开发 CORS（仅配置了白名单时生效；生产同源默认关闭）
  if (deps.corsOrigins?.length) {
    app.use(corsMiddleware(deps.corsOrigins));
  }
  // M4-01 限流（默认开启；测试可传 null 关闭；健康检查自动豁免）
  if (deps.rateLimiter !== null) {
    app.use(createRateLimitMiddleware({ limiter: deps.rateLimiter }));
    if (deps.rateLimiter) {
      startPruning(deps.rateLimiter);
    }
  }
  // 限制请求体大小（文档 11.1：限制单消息大小）；须在 matchmaking 之前（路由使用 req.body）
  app.use(express.json({ limit: "16kb" }));
  // Colyseus 房间匹配 HTTP 端点（自实现；官方中间件 body 读取与 Express 冲突，弃用）
  app.use(createMatchmakingRouter(deps.rooms?.seatRegistry ?? new SeatRegistry()));

  if (deps.auth) {
    // 写请求 Origin 校验（CSRF 防护）
    app.use("/api/v1", originGuard(deps.auth.allowedOrigins));
    app.use(
      "/api/v1",
      createAuthRouter({
        store: deps.auth.store,
        cookieName: deps.auth.cookieName,
        sessionTtlDays: deps.auth.sessionTtlDays,
        secureCookie: deps.auth.secureCookie,
        logger,
      }),
    );
  }

  if (deps.rooms) {
    app.use(
      "/api/v1",
      createRoomRouter({
        seatRegistry: deps.rooms.seatRegistry,
        session: deps.rooms.session,
        createMatchRoomInstance: deps.rooms.createMatchRoomInstance,
        logger,
      }),
    );
  }

  app.get("/health/live", (_req: Request, res: Response) => {
    res.status(200).json({ status: "ok" });
  });

  app.get("/health/ready", (_req: Request, res: Response) => {
    const results = checks();
    const allOk = results.every((c) => c.status === "ok");
    res.status(allOk ? 200 : 503).json({
      status: allOk ? "ok" : "not_ready",
      checks: results,
    });
  });

  // M4-02 监控：运行指标（Tick p95/事件循环/内存/连接/房间阶段/结算失败率，文档 12.2）
  app.get("/health/metrics", (_req: Request, res: Response) => {
    if (!deps.metrics) {
      res.status(404).json({ error: { code: "INVALID_REQUEST", message: "metrics disabled" } });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json(deps.metrics.snapshot());
  });

  // 统一 JSON 404（错误码集合固定，INVALID_REQUEST 覆盖请求无效语义）
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: { code: "INVALID_REQUEST", message: "route not found" } });
  });

  void logger;
  return app;
}

// ---------- Colyseus matchmaking 路由（自实现） ----------

const MATCHMAKE_METHODS = ["joinOrCreate", "create", "join", "joinById", "reconnect"] as const;
type MatchmakeMethod = (typeof MATCHMAKE_METHODS)[number];

/**
 * 处理 /matchmake/:method/:roomName。
 * 替代官方 createNodeMatchmakingMiddleware（其内置 readBody 与 Express 5 请求流不兼容导致挂起）。
 * 响应结构兼容客户端 SDK 期望（room 嵌套对象 + protocol）。
 */
export function createMatchmakingRouter(seatRegistry: SeatRegistry): Router {
  const router = Router();
  router.post("/matchmake/:method/:roomName", async (req: Request, res: Response) => {
    const method = String(req.params.method ?? "");
    if (!(MATCHMAKE_METHODS as readonly string[]).includes(method)) {
      res
        .status(404)
        .json({ error: { code: "INVALID_REQUEST", message: "invalid matchmake method" } });
      return;
    }
    const roomName = String(req.params.roomName ?? "");
    // joinById 的 roomName 参数即房间码；路由层校验并消费座位凭证（onAuth 无法获得 roomId）。
    // 座位身份由服务端注入到 options（覆盖客户端同名字段），静态 onAuth 据此返回 auth，
    // 客户端无法伪造（座位校验先于注入）。
    const requestBody = (req.body ?? {}) as Record<string, unknown>;
    // Rebuild matchmaker options from trusted server values. Passing the request body
    // through would let callers override room identity, storage, timers, or visibility.
    let body: Record<string, unknown> = {};
    if (method === "joinById") {
      const seatToken = requestBody.seatToken;
      const seat =
        typeof seatToken === "string"
          ? seatRegistry.consumeSeat(roomName.toUpperCase(), seatToken)
          : undefined;
      if (!seat) {
        res.status(400).json({
          error: { code: "INVALID_REQUEST", message: "座位凭证无效或已使用" },
        });
        return;
      }
      body = { _seatAuth: { userId: seat.userId, displayName: seat.displayName } };
    } else if (method === "create") {
      // 单人测试快捷流程（文档 3.5 单人模式）：body.solo=true 时注入匿名游客身份与单人房间配置，
      // 无需登录/座位凭证即可直接开局（本地预览与独立测试用）。
      if (requestBody.solo === true) {
        const displayName =
          typeof requestBody.displayName === "string" &&
          requestBody.displayName.trim().length > 0 &&
          requestBody.displayName.trim().length <= 20 &&
          // eslint-disable-next-line no-control-regex -- validate the display-name protocol boundary
          !/[\u0000-\u001f\u007f]/.test(requestBody.displayName)
            ? requestBody.displayName.trim()
            : "测试玩家";
        body._seatAuth = {
          userId: `solo-${randomUUID()}`,
          displayName,
        };
        body.seatRegistry = seatRegistry;
        body.maxPlayers = 1;
        body.privateRoom = true;
      }
    } else if (requestBody.solo === true) {
      res.status(400).json({
        error: { code: "INVALID_REQUEST", message: "solo mode only supports create" },
      });
      return;
    } else if (method === "reconnect") {
      if (
        typeof requestBody.reconnectionToken !== "string" ||
        requestBody.reconnectionToken.length === 0
      ) {
        res.status(400).json({
          error: { code: "INVALID_REQUEST", message: "reconnection token required" },
        });
        return;
      }
      body = { reconnectionToken: requestBody.reconnectionToken };
    }
    try {
      const fn = matchMaker[method as MatchmakeMethod] as (
        name: string,
        options: unknown,
        ctx: unknown,
      ) => Promise<{ name: string; roomId: string; sessionId: string; processId: string }>;
      const result = await fn(roomName, body, {
        token: undefined,
        headers: req.headers,
        ip: req.ip,
      });
      // 客户端 SDK 期望嵌套 room 对象（buildEndpoint 使用 room.processId + room.roomId
      // 构造 ws 连接 URL）。protocol 字段是 URL scheme（"ws"/"wss"/"h3"），
      // 官方 0.17 ws 传输默认不设置（客户端回退 "ws"），此处显式 "ws" 与之一致。
      res.status(200).json({
        ...result,
        room: { name: result.name, roomId: result.roomId, processId: result.processId },
        protocol: "ws",
      });
    } catch (err) {
      const e = err as { message?: string; code?: number };
      res.status(400).json({
        error: { code: "INVALID_REQUEST", message: e.message ?? "matchmake failed" },
      });
    }
  });
  return router;
}
