import type { PrismaClient } from "@prisma/client";
import type { AuthStore, SessionRecord, UserRecord } from "./store.ts";

function toUserRecord(row: {
  id: string;
  type: string;
  displayName: string;
  createdAt: Date;
  lastSeenAt: Date;
}): UserRecord {
  return {
    id: row.id,
    type: row.type === "ACCOUNT" ? "ACCOUNT" : "GUEST",
    displayName: row.displayName,
    createdAt: row.createdAt,
    lastSeenAt: row.lastSeenAt,
  };
}

/** Prisma/PostgreSQL 实现。 */
export class PrismaAuthStore implements AuthStore {
  constructor(private readonly prisma: PrismaClient) {}

  async createGuestUser(displayName: string): Promise<UserRecord> {
    const row = await this.prisma.user.create({
      data: { type: "GUEST", displayName },
    });
    return toUserRecord(row);
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    const row = await this.prisma.user.findUnique({ where: { id } });
    return row ? toUserRecord(row) : null;
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    createdIpHash: string | null;
  }): Promise<SessionRecord> {
    return this.prisma.session.create({
      data: {
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        createdIpHash: input.createdIpHash,
      },
    });
  }

  async getSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    return this.prisma.session.findUnique({ where: { tokenHash } });
  }

  async touchUser(userId: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { lastSeenAt: new Date() },
    });
  }
}
