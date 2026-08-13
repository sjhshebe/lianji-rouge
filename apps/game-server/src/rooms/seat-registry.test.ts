import { describe, expect, it } from "vitest";
import { SeatRegistry, SeatRegistryError } from "./seat-registry.ts";

describe("SeatRegistry", () => {
  it("创建房间：合法最大人数与房间码格式", () => {
    const registry = new SeatRegistry();
    const room = registry.createRoom(4);
    expect(room.code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
    expect(room.maxPlayers).toBe(4);
    expect(room.phase).toBe("LOBBY");
    expect(room.seats).toEqual([]);
  });

  it("非法最大人数被拒绝", () => {
    const registry = new SeatRegistry();
    expect(() => registry.createRoom(1)).toThrow(/maxPlayers/);
    expect(() => registry.createRoom(5)).toThrow(/maxPlayers/);
    expect(() => registry.createRoom(4.5)).toThrow(/maxPlayers/);
  });

  it("申请座位：返回凭证，重复申请同用户被拒", () => {
    const registry = new SeatRegistry();
    const room = registry.createRoom(4);
    const seat = registry.reserveSeat(room.code, { userId: "u1", displayName: "A" });
    expect(seat.token.length).toBeGreaterThan(20);
    expect(() => registry.reserveSeat(room.code, { userId: "u1", displayName: "A" })).toThrowError(
      new SeatRegistryError("ROOM_FULL"),
    );
  });

  it("房间不存在时申请座位返回 ROOM_NOT_FOUND", () => {
    const registry = new SeatRegistry();
    expect(() => registry.reserveSeat("NOPE99", { userId: "u1", displayName: "A" })).toThrowError(
      new SeatRegistryError("ROOM_NOT_FOUND"),
    );
  });

  it("房间满员返回 ROOM_FULL", () => {
    const registry = new SeatRegistry();
    const room = registry.createRoom(2);
    registry.reserveSeat(room.code, { userId: "u1", displayName: "A" });
    registry.reserveSeat(room.code, { userId: "u2", displayName: "B" });
    expect(() => registry.reserveSeat(room.code, { userId: "u3", displayName: "C" })).toThrowError(
      new SeatRegistryError("ROOM_FULL"),
    );
  });

  it("消费座位：一次性使用，重复消费无效", () => {
    const registry = new SeatRegistry();
    const room = registry.createRoom(4);
    const seat = registry.reserveSeat(room.code, { userId: "u1", displayName: "A" });
    const consumed = registry.consumeSeat(room.code, seat.token);
    expect(consumed?.userId).toBe("u1");
    expect(registry.consumeSeat(room.code, seat.token)).toBeUndefined();
    expect(registry.consumeSeat(room.code, "bad-token")).toBeUndefined();
  });

  it("释放座位后移除历史记录并可重新申请", () => {
    const registry = new SeatRegistry();
    const room = registry.createRoom(4);
    const seat = registry.reserveSeat(room.code, { userId: "u1", displayName: "A" });
    registry.consumeSeat(room.code, seat.token);
    registry.releaseSeat(room.code, seat.token);
    expect(registry.consumeSeat(room.code, seat.token)).toBeUndefined();
    expect(registry.reserveSeat(room.code, { userId: "u1", displayName: "A" })).toBeDefined();
  });

  it("未消费的过期预约不再占用容量", () => {
    const registry = new SeatRegistry();
    const room = registry.createRoom(2);
    const stale = registry.reserveSeat(room.code, { userId: "u1", displayName: "A" });
    stale.expiresAt = Date.now() - 1;
    registry.reserveSeat(room.code, { userId: "u2", displayName: "B" });
    expect(() => registry.reserveSeat(room.code, { userId: "u3", displayName: "C" })).not.toThrow();
  });

  it("非 LOBBY 阶段申请座位返回 GAME_ALREADY_STARTED", () => {
    const registry = new SeatRegistry();
    const room = registry.createRoom(4);
    registry.setPhase(room.code, "LOADING");
    expect(() => registry.reserveSeat(room.code, { userId: "u1", displayName: "A" })).toThrowError(
      new SeatRegistryError("GAME_ALREADY_STARTED"),
    );
  });

  it("删除房间后查询为空", () => {
    const registry = new SeatRegistry();
    const room = registry.createRoom(4);
    registry.delete(room.code);
    expect(registry.getRoom(room.code)).toBeUndefined();
  });
});
