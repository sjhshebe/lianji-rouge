import { describe, expect, it } from "vitest";
import {
  generateRoomCode,
  isValidRoomCode,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_MIN_LENGTH,
} from "./room-code.ts";

describe("房间码生成（文档 4.2）", () => {
  it("默认生成 6 位且字符集合法", () => {
    const code = generateRoomCode();
    expect(code.length).toBe(ROOM_CODE_MIN_LENGTH);
    expect(isValidRoomCode(code)).toBe(true);
  });

  it("支持 6-8 位长度", () => {
    expect(generateRoomCode(6).length).toBe(6);
    expect(generateRoomCode(7).length).toBe(7);
    expect(generateRoomCode(8).length).toBe(8);
  });

  it("字符集不含 0/O/1/I", () => {
    expect(ROOM_CODE_ALPHABET).not.toMatch(/[01OI]/);
    expect(ROOM_CODE_ALPHABET.length).toBeGreaterThanOrEqual(32);
  });

  it("两次生成大概率不同", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      seen.add(generateRoomCode());
    }
    expect(seen.size).toBe(200);
  });

  it("非法长度抛出稳定错误", () => {
    expect(() => generateRoomCode(5)).toThrow(/room code length/);
    expect(() => generateRoomCode(9)).toThrow(/room code length/);
    expect(() => generateRoomCode(6.5)).toThrow(/room code length/);
  });

  it("格式校验：非法字符与长度", () => {
    expect(isValidRoomCode("ABC234")).toBe(true);
    expect(isValidRoomCode("ABC12O")).toBe(false); // O
    expect(isValidRoomCode("ABC12I")).toBe(false); // I
    expect(isValidRoomCode("ABC120")).toBe(false); // 0
    expect(isValidRoomCode("ABC121")).toBe(false); // 1
    expect(isValidRoomCode("ABC12")).toBe(false); // 过短
    expect(isValidRoomCode("ABCDEFGHI")).toBe(false); // 过长
    expect(isValidRoomCode("abc123")).toBe(false); // 小写
    expect(isValidRoomCode(123456 as unknown as string)).toBe(false);
  });
});
