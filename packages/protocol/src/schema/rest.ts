import { z } from "zod";
import { ERROR_CODES } from "../errors.js";
import { DisplayNameSchema, RoomCodeSchema } from "./common.js";

/**
 * REST API Schema（开发文档 7.1）。
 * 统一前缀 /api/v1。请求 Schema 使用 .strict() 拒绝未知字段。
 */

// ---------- 请求 ----------

/** POST /sessions/guest：创建或恢复游客会话。会话令牌经 HttpOnly Cookie 下发，不出现在请求/响应体中。 */
export const GuestSessionRequestSchema = z.object({ displayName: DisplayNameSchema }).strict();

/** POST /rooms：创建私人房间，返回房间码。 */
export const CreateRoomRequestSchema = z.object({}).strict();

/** POST /rooms/{code}/reservations：申请加入座位。 */
export const ReserveSeatRequestSchema = z
  .object({ displayName: DisplayNameSchema.optional() })
  .strict();

// ---------- 响应 ----------

/** GET /catalog：客户端、协议与内容版本。 */
export const CatalogResponseSchema = z
  .object({
    buildVersion: z.string().min(1),
    protocolVersion: z.number().int().positive(),
    contentVersion: z.number().int().nonnegative(),
  })
  .strict();

/** POST /sessions/guest 响应：身份信息；令牌只在 Cookie 中。 */
export const GuestSessionResponseSchema = z
  .object({
    userId: z.string().min(1),
    displayName: DisplayNameSchema,
  })
  .strict();

/** POST /rooms 响应：房间码。座位凭证通过独立接口发放，避免进入 URL。 */
export const CreateRoomResponseSchema = z.object({ code: RoomCodeSchema }).strict();

/** 房间阶段（文档 6.1 状态机）。 */
export const RoomPhaseSchema = z.enum(["LOBBY", "LOADING", "IN_GAME", "SETTLING", "CLOSED"]);

/** GET /rooms/{code} 响应：只暴露可加入性信息，不泄露成员隐私（文档 7.1）。 */
export const RoomInfoResponseSchema = z
  .object({
    code: RoomCodeSchema,
    phase: RoomPhaseSchema,
    playerCount: z.number().int().min(0).max(4),
    maxPlayers: z.number().int().min(1).max(4),
  })
  .strict();

/** POST /rooms/{code}/reservations 响应。 */
export const ReserveSeatResponseSchema = z.object({ reservationToken: z.string().min(1) }).strict();

// ---------- 错误响应 ----------

export const ErrorResponseSchema = z.object({
  error: z
    .object({
      code: z.enum(ERROR_CODES),
      message: z.string().min(1),
      requestId: z.string().min(1).optional(),
      detail: z.unknown().optional(),
    })
    .strict(),
});

// ---------- 推断类型 ----------

export type GuestSessionRequest = z.infer<typeof GuestSessionRequestSchema>;
export type CreateRoomRequest = z.infer<typeof CreateRoomRequestSchema>;
export type ReserveSeatRequest = z.infer<typeof ReserveSeatRequestSchema>;
export type CatalogResponse = z.infer<typeof CatalogResponseSchema>;
export type GuestSessionResponse = z.infer<typeof GuestSessionResponseSchema>;
export type CreateRoomResponse = z.infer<typeof CreateRoomResponseSchema>;
export type RoomPhase = z.infer<typeof RoomPhaseSchema>;
export type RoomInfoResponse = z.infer<typeof RoomInfoResponseSchema>;
export type ReserveSeatResponse = z.infer<typeof ReserveSeatResponseSchema>;
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
