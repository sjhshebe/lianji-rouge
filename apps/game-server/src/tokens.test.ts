import { describe, expect, it } from "vitest";
import {
  generateSessionToken,
  hashIp,
  hashSessionToken,
  isValidTokenFormat,
  SESSION_TOKEN_LENGTH,
} from "./auth/tokens.js";
import { parseCookies } from "./auth/cookies.js";

describe("会话令牌", () => {
  it("生成固定长度、URL 安全的令牌", () => {
    const token = generateSessionToken();
    expect(token.length).toBe(SESSION_TOKEN_LENGTH);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("两次生成互不相同", () => {
    expect(generateSessionToken()).not.toBe(generateSessionToken());
  });

  it("哈希稳定且不同令牌哈希不同", () => {
    const t1 = "abc";
    expect(hashSessionToken(t1)).toBe(hashSessionToken(t1));
    expect(hashSessionToken(t1)).not.toBe(hashSessionToken("abd"));
  });

  it("令牌格式校验", () => {
    expect(isValidTokenFormat(generateSessionToken())).toBe(true);
    expect(isValidTokenFormat("short")).toBe(false);
    expect(isValidTokenFormat(123)).toBe(false);
    expect(isValidTokenFormat(undefined)).toBe(false);
  });

  it("IP 哈希为固定长度 hex，且不回显原 IP", () => {
    const h = hashIp("203.0.113.7");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain("203.0.113.7");
  });
});

describe("parseCookies", () => {
  it("空头返回空对象", () => {
    expect(parseCookies(undefined)).toEqual({});
    expect(parseCookies("")).toEqual({});
  });

  it("解析单个与多个 Cookie", () => {
    expect(parseCookies("a=1")).toEqual({ a: "1" });
    expect(parseCookies("a=1; b=2; c=3")).toEqual({ a: "1", b: "2", c: "3" });
  });

  it("容忍空格与空项", () => {
    expect(parseCookies(" a = 1 ;  ; b=2 ")).toEqual({ a: "1", b: "2" });
  });

  it("跳过无等号项", () => {
    expect(parseCookies("a=1; bad; b=2")).toEqual({ a: "1", b: "2" });
  });
});
