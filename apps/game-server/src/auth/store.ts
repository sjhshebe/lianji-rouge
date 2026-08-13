/**
 * 认证存储接口与实现。
 * 接口便于测试注入（内存实现）；生产使用 Prisma/PostgreSQL。
 */

export type UserType = "GUEST" | "ACCOUNT";

export interface UserRecord {
  id: string;
  type: UserType;
  displayName: string;
  createdAt: Date;
  lastSeenAt: Date;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface AuthStore {
  createGuestUser(displayName: string): Promise<UserRecord>;
  getUserById(id: string): Promise<UserRecord | null>;
  createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    createdIpHash: string | null;
  }): Promise<SessionRecord>;
  getSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  touchUser(userId: string): Promise<void>;
}
