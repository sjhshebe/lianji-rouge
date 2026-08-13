import { Router, type Request, type Response } from "express";
import {
  CreateRoomResponseSchema,
  ReserveSeatResponseSchema,
  RoomInfoResponseSchema,
} from "@roguelink/protocol";
import type { SeatRegistry, SeatRegistryError } from "./seat-registry.ts";
import type { SessionDeps } from "../auth/session.ts";
import { resolveSessionUser } from "../auth/session.ts";
import type { RoomPhase } from "./schema.ts";

export interface RoomRouteDeps {
  seatRegistry: SeatRegistry;
  session: SessionDeps;
  /** 在 Colyseus matchmaker 中创建房间实例（房间码作为 roomId）。 */
  createMatchRoomInstance: (input: { code: string; maxPlayers: number }) => Promise<void>;
  logger?: Pick<Console, "info" | "warn" | "error">;
}

function errorResponse(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ error: { code, message } });
}

export function createRoomRouter(deps: RoomRouteDeps): Router {
  const { seatRegistry, session, logger = console } = deps;
  const router = Router();

  /** POST /rooms：创建私人房间（需有效会话），返回房间码（文档 7.1）。 */
  router.post("/rooms", async (req: Request, res: Response) => {
    try {
      const user = await resolveSessionUser(req, session);
      if (!user) {
        errorResponse(res, 401, "SESSION_EXPIRED", "请先登录后再创建房间");
        return;
      }
      const registration = seatRegistry.createRoom();
      await deps.createMatchRoomInstance({
        code: registration.code,
        maxPlayers: registration.maxPlayers,
      });
      logger.info(`[rooms] created ${registration.code} by ${user.userId}`);
      const body = CreateRoomResponseSchema.parse({ code: registration.code });
      res.status(201).json(body);
    } catch (err) {
      logger.error("[rooms] create failed", err);
      errorResponse(res, 500, "INVALID_REQUEST", "服务器内部错误");
    }
  });

  /** GET /rooms/{code}：查询房间可加入性，不泄露成员隐私（文档 7.1）。 */
  router.get("/rooms/:code", (req: Request, res: Response) => {
    const code = typeof req.params.code === "string" ? req.params.code.toUpperCase() : "";
    const room = seatRegistry.getRoom(code);
    if (!room) {
      errorResponse(res, 404, "ROOM_NOT_FOUND", "房间不存在或已关闭");
      return;
    }
    const usedSeats = room.seats.filter((seat) => seat.used).length;
    const body = RoomInfoResponseSchema.parse({
      code: room.code,
      phase: room.phase as RoomPhase,
      playerCount: usedSeats,
      maxPlayers: room.maxPlayers,
    });
    res.status(200).json(body);
  });

  /** POST /rooms/{code}/reservations：申请加入座位（需有效会话），返回座位凭证（文档 7.1）。 */
  router.post("/rooms/:code/reservations", async (req: Request, res: Response) => {
    try {
      const user = await resolveSessionUser(req, session);
      if (!user) {
        errorResponse(res, 401, "SESSION_EXPIRED", "请先登录后再申请加入");
        return;
      }
      const code = typeof req.params.code === "string" ? req.params.code.toUpperCase() : "";
      const seat = seatRegistry.reserveSeat(code, {
        userId: user.userId,
        displayName: user.displayName,
      });
      const body = ReserveSeatResponseSchema.parse({ reservationToken: seat.token });
      res.status(201).json(body);
    } catch (err) {
      if (err instanceof Error && "code" in err) {
        const code = (err as SeatRegistryError).code;
        const map: Record<string, [number, string, string]> = {
          ROOM_NOT_FOUND: [404, "ROOM_NOT_FOUND", "房间不存在或已关闭"],
          ROOM_FULL: [403, "ROOM_FULL", "房间已满"],
          GAME_ALREADY_STARTED: [409, "GAME_ALREADY_STARTED", "对局已经开始，无法加入"],
        };
        const entry = map[code] ?? [500, "INVALID_REQUEST", "服务器内部错误"];
        const [status, errCode, message] = entry;
        errorResponse(res, status, errCode, message);
        return;
      }
      logger.error("[rooms] reserve failed", err);
      errorResponse(res, 500, "INVALID_REQUEST", "服务器内部错误");
    }
  });

  return router;
}
