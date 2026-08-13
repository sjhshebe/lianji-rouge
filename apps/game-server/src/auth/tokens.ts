import { createHash, randomBytes } from "node:crypto";

/** 会话令牌字符数（32 字节 base64url = 43 字符）。 */
export const SESSION_TOKEN_LENGTH = 43;

/** 生成密码学安全会话令牌（256 bit，URL 安全）。原始令牌只进 Cookie，绝不入库。 */
export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** 令牌哈希（SHA-256）。数据库只存哈希（开发文档 11.1）。 */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** 是否疑似有效格式的会话令牌（防格式错误输入进入哈希比对）。 */
export function isValidTokenFormat(token: unknown): token is string {
  return typeof token === "string" && token.length === SESSION_TOKEN_LENGTH;
}

/** 客户端 IP 哈希（文档 8.1 created_ip_hash；避免以明文存储客户端地址）。 */
export function hashIp(ip: string): string {
  return createHash("sha256").update(ip).digest("hex");
}
