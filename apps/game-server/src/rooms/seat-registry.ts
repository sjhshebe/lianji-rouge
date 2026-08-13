import { randomBytes } from "node:crypto";
import { generateRoomCode } from "./room-code.ts";
import type { RoomPhase } from "./schema.ts";

/** 座位凭证：join 房间时必须提供，使用后作废（防重复加入）。 */
export interface Seat {
  token: string;
  userId: string;
  displayName: string;
  used: boolean;
  /** Unused reservations expire so abandoned joins cannot fill a room forever. */
  expiresAt: number;
}

/** 房间注册信息（REST 层与房间实例共享，单进程内存存储）。 */
export interface RoomRegistration {
  code: string;
  maxPlayers: number;
  seats: Seat[];
  phase: RoomPhase;
  createdAt: number;
}

const MAX_PLAYERS_MIN = 2;
const MAX_PLAYERS_MAX = 4;
const SEAT_RESERVATION_TTL_MS = 60_000;

export function generateSeatToken(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * 座位注册表：管理房间创建、座位预订与使用。
 * MVP 单进程内存实现（文档 14.4：多实例需引入 Redis）。
 */
export class SeatRegistry {
  private rooms = new Map<string, RoomRegistration>();

  /** 创建房间，返回注册信息。 */
  createRoom(maxPlayers = 4): RoomRegistration {
    if (
      !Number.isInteger(maxPlayers) ||
      maxPlayers < MAX_PLAYERS_MIN ||
      maxPlayers > MAX_PLAYERS_MAX
    ) {
      throw new Error(`invalid maxPlayers ${maxPlayers}: must be an integer in [2, 4]`);
    }
    const code = generateRoomCode();
    if (this.rooms.has(code)) {
      // 碰撞重试（字母表 32^6 空间，碰撞概率极低）
      return this.createRoom(maxPlayers);
    }
    const registration: RoomRegistration = {
      code,
      maxPlayers,
      seats: [],
      phase: "LOBBY",
      createdAt: Date.now(),
    };
    this.rooms.set(code, registration);
    return registration;
  }

  getRoom(code: string): RoomRegistration | undefined {
    return this.rooms.get(code);
  }

  /** 申请座位：房间必须存在且处于 LOBBY、未满、该用户未占座。 */
  reserveSeat(code: string, input: { userId: string; displayName: string }): Seat {
    const room = this.rooms.get(code);
    if (!room) {
      throw new SeatRegistryError("ROOM_NOT_FOUND");
    }
    if (room.phase !== "LOBBY") {
      throw new SeatRegistryError("GAME_ALREADY_STARTED");
    }
    this.pruneExpiredSeats(room);
    if (room.seats.length >= room.maxPlayers) {
      throw new SeatRegistryError("ROOM_FULL");
    }
    if (room.seats.some((seat) => seat.userId === input.userId && !seat.used)) {
      throw new SeatRegistryError("ROOM_FULL");
    }
    const seat: Seat = {
      token: generateSeatToken(),
      userId: input.userId,
      displayName: input.displayName,
      used: false,
      expiresAt: Date.now() + SEAT_RESERVATION_TTL_MS,
    };
    room.seats.push(seat);
    return seat;
  }

  /** 消费座位（join 房间时调用）；返回座位信息或 undefined。 */
  consumeSeat(code: string, token: string): Seat | undefined {
    const room = this.rooms.get(code);
    if (!room) {
      return undefined;
    }
    this.pruneExpiredSeats(room);
    const seat = room.seats.find((s) => s.token === token);
    if (!seat || seat.used || seat.expiresAt <= Date.now()) {
      return undefined;
    }
    seat.used = true;
    return seat;
  }

  /** Release the active record; the player may request a fresh one if they return. */
  releaseSeat(code: string, token: string): void {
    const room = this.rooms.get(code);
    if (room) {
      room.seats = room.seats.filter((seat) => seat.token !== token);
    }
  }

  private pruneExpiredSeats(room: RoomRegistration, now = Date.now()): void {
    room.seats = room.seats.filter((seat) => seat.used || seat.expiresAt > now);
  }

  setPhase(code: string, phase: RoomPhase): void {
    const room = this.rooms.get(code);
    if (room) {
      room.phase = phase;
    }
  }

  /** 房间关闭时清理注册信息。 */
  delete(code: string): void {
    this.rooms.delete(code);
  }
}

export class SeatRegistryError extends Error {
  constructor(readonly code: "ROOM_NOT_FOUND" | "ROOM_FULL" | "GAME_ALREADY_STARTED") {
    super(code);
    this.name = "SeatRegistryError";
  }
}
