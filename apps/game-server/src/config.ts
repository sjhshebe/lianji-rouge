/**
 * 服务配置：从环境变量加载并做运行时校验。
 * 密钥类配置禁止写入源码；本文件只处理非敏感启动参数。
 */

export type NodeEnv = "development" | "test" | "production";

export interface AppConfig {
  /** 监听地址，默认 0.0.0.0（容器内可访问） */
  host: string;
  /** 监听端口，默认 3000 */
  port: number;
  nodeEnv: NodeEnv;
  /** PostgreSQL 连接串（Prisma），缺省则认证接口不可用 */
  databaseUrl: string | undefined;
  /** 会话 Cookie 名称 */
  sessionCookieName: string;
  /** 会话有效期（天） */
  sessionTtlDays: number;
  /** 允许的跨域来源（写请求 Origin 校验白名单） */
  allowedOrigins: string[];
}

const DEFAULT_HOST = "0.0.0.0";
const DEFAULT_PORT = 3000;
const DEFAULT_COOKIE_NAME = "roguelink_session";
const DEFAULT_TTL_DAYS = 30;

function parsePort(raw: string): number {
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`invalid PORT "${raw}": must be an integer in [1, 65535]`);
  }
  return port;
}

function parseNodeEnv(raw: string | undefined): NodeEnv {
  if (raw === "production" || raw === "test") {
    return raw;
  }
  return "development";
}

function parseTtlDays(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") {
    return DEFAULT_TTL_DAYS;
  }
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    throw new Error(`invalid SESSION_TTL_DAYS "${raw}": must be an integer in [1, 365]`);
  }
  return days;
}

function parseAllowedOrigins(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === "") {
    // 开发默认：本地前端（Vite dev 与 Docker nginx）
    return ["http://localhost:5173", "http://localhost:8080"];
  }
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const host = env.HOST?.trim() || DEFAULT_HOST;
  const port = env.PORT?.trim() ? parsePort(env.PORT.trim()) : DEFAULT_PORT;
  return {
    host,
    port,
    nodeEnv: parseNodeEnv(env.NODE_ENV),
    databaseUrl: env.DATABASE_URL?.trim() || undefined,
    sessionCookieName: env.SESSION_COOKIE_NAME?.trim() || DEFAULT_COOKIE_NAME,
    sessionTtlDays: parseTtlDays(env.SESSION_TTL_DAYS),
    allowedOrigins: parseAllowedOrigins(env.ALLOWED_ORIGINS),
  };
}
