import { describe, expect, it } from "vitest";
import { ERROR_CODES, errorMessage, isErrorCode, PROTOCOL_VERSION } from "./index.js";

describe("稳定错误码", () => {
  it("包含文档 7.1 规定的 7 个错误码", () => {
    expect(ERROR_CODES).toEqual([
      "ROOM_NOT_FOUND",
      "ROOM_FULL",
      "GAME_ALREADY_STARTED",
      "SESSION_EXPIRED",
      "VERSION_MISMATCH",
      "RATE_LIMITED",
      "INVALID_REQUEST",
    ]);
  });

  it("错误码无重复", () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
  });

  it("每个错误码都有非空文案", () => {
    for (const code of ERROR_CODES) {
      expect(errorMessage(code).length).toBeGreaterThan(0);
    }
  });

  it("isErrorCode 正确识别合法与非法值", () => {
    expect(isErrorCode("ROOM_NOT_FOUND")).toBe(true);
    expect(isErrorCode("UNKNOWN_CODE")).toBe(false);
    expect(isErrorCode(123)).toBe(false);
    expect(isErrorCode(undefined)).toBe(false);
  });
});

describe("协议版本", () => {
  it("PROTOCOL_VERSION 为正整数", () => {
    expect(Number.isInteger(PROTOCOL_VERSION)).toBe(true);
    expect(PROTOCOL_VERSION).toBeGreaterThan(0);
    expect(PROTOCOL_VERSION).toBe(1);
  });
});
