import { z } from "zod";

/**
 * 玩家昵称：1-20 个可见字符。
 * 渲染时按纯文本处理（不允许 HTML）；拒绝控制字符。
 */
export const DisplayNameSchema = z
  .string()
  .min(1, "昵称不能为空")
  .max(20, "昵称最长 20 个字符")
  .refine(
    // eslint-disable-next-line no-control-regex -- 此处正是为了检测控制字符
    (value) => !/[\u0000-\u001f\u007f]/.test(value),
    "昵称不能包含控制字符",
  );

/**
 * 房间码：6-8 位，排除易混淆字符 0/O/1/I（开发文档 4.2）。
 * 可用字符集：2-9 与 A-Z 去掉 I、O。
 */
export const RoomCodeSchema = z.string().regex(/^[2-9A-HJ-NP-Z]{6,8}$/, "房间码格式无效");

/** 一次性命令幂等 ID（文档 7.2：一次性命令用 commandId 去重）。 */
export const CommandIdSchema = z.string().min(1, "commandId 不能为空").max(64, "commandId 过长");

/** 角色 ID。 */
export const CharacterIdSchema = z.string().min(1).max(32);

/** 玩家 ID。 */
export const PlayerIdSchema = z.string().min(1).max(64);

/** 有限数值：拒绝 NaN / Infinity / 越界（文档 6.2、11.1）。 */
export const FiniteNumberSchema = z.number().finite("必须是有限数值");

/** 坐标轴输入：-1..1 的有限数（文档 6.2 移动/瞄准向量）。 */
export const AxisValueSchema = z.number().finite("必须是有限数值").min(-1, "越界").max(1, "越界");

/** 非负 32 位安全整数（序号、位掩码、时长等）。 */
export const NonNegativeIntSchema = z
  .number()
  .int("必须是整数")
  .min(0, "不能为负")
  .max(2_147_483_647);

export type DisplayName = z.infer<typeof DisplayNameSchema>;
export type RoomCode = z.infer<typeof RoomCodeSchema>;
export type CommandId = z.infer<typeof CommandIdSchema>;
export type CharacterId = z.infer<typeof CharacterIdSchema>;
export type PlayerId = z.infer<typeof PlayerIdSchema>;
export type AxisValue = z.infer<typeof AxisValueSchema>;
