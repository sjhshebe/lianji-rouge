import { describe, expect, it } from "vitest";
import {
  CreateRoomRequestSchema,
  ErrorResponseSchema,
  GuestSessionRequestSchema,
  GuestSessionResponseSchema,
  ReserveSeatRequestSchema,
  RoomInfoResponseSchema,
} from "../index.js";

describe("GuestSessionRequestSchema", () => {
  it("接受合法昵称", () => {
    expect(GuestSessionRequestSchema.safeParse({ displayName: "守卫" }).success).toBe(true);
  });

  it("非法：昵称空/超长", () => {
    expect(GuestSessionRequestSchema.safeParse({ displayName: "" }).success).toBe(false);
    expect(GuestSessionRequestSchema.safeParse({ displayName: "a".repeat(21) }).success).toBe(
      false,
    );
  });

  it("非法：缺失字段与未知字段（strict）", () => {
    expect(GuestSessionRequestSchema.safeParse({}).success).toBe(false);
    expect(GuestSessionRequestSchema.safeParse({ displayName: "ok", extra: 1 }).success).toBe(
      false,
    );
  });
});

describe("CreateRoomRequestSchema 与 ReserveSeatRequestSchema", () => {
  it("CreateRoom 只接受空对象，未知字段被拒绝", () => {
    expect(CreateRoomRequestSchema.safeParse({}).success).toBe(true);
    expect(CreateRoomRequestSchema.safeParse({ code: "ABC234" }).success).toBe(false);
  });

  it("ReserveSeat 可选昵称，未知字段被拒绝", () => {
    expect(ReserveSeatRequestSchema.safeParse({}).success).toBe(true);
    expect(ReserveSeatRequestSchema.safeParse({ displayName: "游侠" }).success).toBe(true);
    expect(ReserveSeatRequestSchema.safeParse({ token: "x" }).success).toBe(false);
  });
});

describe("响应 Schema", () => {
  it("GuestSessionResponse 校验身份信息", () => {
    expect(
      GuestSessionResponseSchema.safeParse({ userId: "u_1", displayName: "守卫" }).success,
    ).toBe(true);
    expect(GuestSessionResponseSchema.safeParse({ userId: "u_1" }).success).toBe(false);
  });

  it("RoomInfoResponse 校验房间信息且不泄露隐私字段", () => {
    const ok = RoomInfoResponseSchema.safeParse({
      code: "ABC234",
      phase: "LOBBY",
      playerCount: 2,
      maxPlayers: 4,
    });
    expect(ok.success).toBe(true);
    // 多带成员信息（隐私字段）应被拒绝
    expect(
      RoomInfoResponseSchema.safeParse({
        code: "ABC234",
        phase: "LOBBY",
        playerCount: 2,
        maxPlayers: 4,
        members: [{ id: "u_1" }],
      }).success,
    ).toBe(false);
  });

  it("RoomInfoResponse 非法阶段与人数越界被拒绝", () => {
    const base = { code: "ABC234", phase: "LOBBY", playerCount: 2, maxPlayers: 4 };
    expect(RoomInfoResponseSchema.safeParse({ ...base, phase: "BROKEN" }).success).toBe(false);
    expect(RoomInfoResponseSchema.safeParse({ ...base, playerCount: 5 }).success).toBe(false);
    expect(RoomInfoResponseSchema.safeParse({ ...base, maxPlayers: 0 }).success).toBe(false);
  });
});

describe("ErrorResponseSchema", () => {
  it("接受稳定错误码响应", () => {
    expect(
      ErrorResponseSchema.safeParse({
        error: { code: "ROOM_NOT_FOUND", message: "房间不存在" },
      }).success,
    ).toBe(true);
  });

  it("非法：未知错误码、空 message、未知字段", () => {
    expect(
      ErrorResponseSchema.safeParse({ error: { code: "UNKNOWN", message: "x" } }).success,
    ).toBe(false);
    expect(
      ErrorResponseSchema.safeParse({ error: { code: "ROOM_FULL", message: "" } }).success,
    ).toBe(false);
    expect(
      ErrorResponseSchema.safeParse({
        error: { code: "ROOM_FULL", message: "满", leaked: true },
      }).success,
    ).toBe(false);
  });
});
