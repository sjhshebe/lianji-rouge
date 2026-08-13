import { describe, expect, it } from "vitest";
import {
  assertTransition,
  canTransition,
  IllegalTransitionError,
  ROOM_PHASES,
} from "./state-machine.ts";

describe("房间状态机（文档 6.1）", () => {
  it("完整阶段集合正确", () => {
    expect(ROOM_PHASES).toEqual(["LOBBY", "LOADING", "IN_GAME", "SETTLING", "CLOSED"]);
  });

  it("合法转换", () => {
    expect(canTransition("LOBBY", "LOADING")).toBe(true);
    expect(canTransition("LOBBY", "CLOSED")).toBe(true);
    expect(canTransition("LOADING", "IN_GAME")).toBe(true);
    expect(canTransition("LOADING", "CLOSED")).toBe(true);
    expect(canTransition("IN_GAME", "SETTLING")).toBe(true);
    expect(canTransition("IN_GAME", "CLOSED")).toBe(true);
    expect(canTransition("SETTLING", "CLOSED")).toBe(true);
  });

  it("非法转换（跳级/回退/自环）", () => {
    expect(canTransition("LOBBY", "IN_GAME")).toBe(false);
    expect(canTransition("LOBBY", "SETTLING")).toBe(false);
    expect(canTransition("LOADING", "LOBBY")).toBe(false);
    expect(canTransition("IN_GAME", "LOBBY")).toBe(false);
    expect(canTransition("SETTLING", "IN_GAME")).toBe(false);
    expect(canTransition("CLOSED", "LOBBY")).toBe(false);
    expect(canTransition("CLOSED", "CLOSED")).toBe(false);
    expect(canTransition("IN_GAME", "IN_GAME")).toBe(false);
  });

  it("assertTransition 对非法转换抛出稳定错误", () => {
    expect(() => assertTransition("LOBBY", "IN_GAME")).toThrow(IllegalTransitionError);
    expect(() => assertTransition("LOBBY", "IN_GAME")).toThrow(
      "illegal room phase transition: LOBBY -> IN_GAME",
    );
    expect(() => assertTransition("LOADING", "LOADING")).toThrow(IllegalTransitionError);
  });
});
