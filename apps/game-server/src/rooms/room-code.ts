import { randomInt } from "node:crypto";

/**
 * 房间码生成（开发文档 4.2）：
 * - 6-8 位；
 * - 排除易混淆字符 0/O/1/I；
 * - 密码学安全随机（crypto.randomInt 无 modulo bias）。
 */
export const ROOM_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const ROOM_CODE_MIN_LENGTH = 6;
export const ROOM_CODE_MAX_LENGTH = 8;

/** 生成房间码（默认 6 位）。 */
export function generateRoomCode(length: number = ROOM_CODE_MIN_LENGTH): string {
  if (!Number.isInteger(length) || length < ROOM_CODE_MIN_LENGTH || length > ROOM_CODE_MAX_LENGTH) {
    throw new Error(`invalid room code length ${length}: must be in [6, 8]`);
  }
  let code = "";
  for (let i = 0; i < length; i++) {
    code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

/** 字符是否属于房间码字母表。 */
export function isRoomCodeChar(char: string): boolean {
  return char.length === 1 && ROOM_CODE_ALPHABET.includes(char);
}

/** 校验房间码格式（长度 + 字符集）。 */
export function isValidRoomCode(code: string): boolean {
  return (
    code.length >= ROOM_CODE_MIN_LENGTH &&
    code.length <= ROOM_CODE_MAX_LENGTH &&
    [...code].every(isRoomCodeChar)
  );
}
