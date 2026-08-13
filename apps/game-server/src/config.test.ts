import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

const DEFAULT_ORIGINS = ["http://localhost:5173", "http://localhost:8080"];

describe("loadConfig", () => {
  it("无环境变量时使用默认值", () => {
    expect(loadConfig({})).toEqual({
      host: "0.0.0.0",
      port: 3000,
      nodeEnv: "development",
      databaseUrl: undefined,
      sessionCookieName: "roguelink_session",
      sessionTtlDays: 30,
      allowedOrigins: DEFAULT_ORIGINS,
    });
  });

  it("读取合法 PORT、HOST 与 NODE_ENV", () => {
    const config = loadConfig({ PORT: "8080", HOST: "127.0.0.1", NODE_ENV: "production" });
    expect(config.host).toBe("127.0.0.1");
    expect(config.port).toBe(8080);
    expect(config.nodeEnv).toBe("production");
  });

  it("读取会话与数据库配置", () => {
    const config = loadConfig({
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      SESSION_COOKIE_NAME: "my_session",
      SESSION_TTL_DAYS: "14",
      ALLOWED_ORIGINS: "https://game.example.com, https://cdn.example.com",
    });
    expect(config.databaseUrl).toBe("postgresql://u:p@localhost:5432/db");
    expect(config.sessionCookieName).toBe("my_session");
    expect(config.sessionTtlDays).toBe(14);
    expect(config.allowedOrigins).toEqual(["https://game.example.com", "https://cdn.example.com"]);
  });

  it("PORT 非整数时抛出稳定错误", () => {
    expect(() => loadConfig({ PORT: "abc" })).toThrow(/invalid PORT/);
  });

  it("PORT 越界时抛出稳定错误", () => {
    expect(() => loadConfig({ PORT: "70000" })).toThrow(/invalid PORT/);
  });

  it("SESSION_TTL_DAYS 非法时抛出稳定错误", () => {
    expect(() => loadConfig({ SESSION_TTL_DAYS: "0" })).toThrow(/SESSION_TTL_DAYS/);
    expect(() => loadConfig({ SESSION_TTL_DAYS: "400" })).toThrow(/SESSION_TTL_DAYS/);
    expect(() => loadConfig({ SESSION_TTL_DAYS: "abc" })).toThrow(/SESSION_TTL_DAYS/);
  });

  it("未知 NODE_ENV 回退为 development", () => {
    const config = loadConfig({ NODE_ENV: "staging" });
    expect(config.nodeEnv).toBe("development");
  });

  it("空白 HOST 回退为默认值", () => {
    const config = loadConfig({ HOST: "   " });
    expect(config.host).toBe("0.0.0.0");
  });
});
