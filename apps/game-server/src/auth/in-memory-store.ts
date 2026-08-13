import type { AuthStore, SessionRecord, UserRecord } from "./store.ts";

/**
 * 内存实现（仅用于单元测试）：不持久化。
 * 注意：createdIpHash 未实现为哈希（测试不需要），记录原值便于断言。
 */
export class InMemoryAuthStore implements AuthStore {
  private users = new Map<string, UserRecord>();
  private sessions = new Map<string, SessionRecord>();
  private nextUser = 1;
  private nextSession = 1;

  async createGuestUser(displayName: string): Promise<UserRecord> {
    const now = new Date();
    const user: UserRecord = {
      id: `mem_u_${this.nextUser++}`,
      type: "GUEST",
      displayName,
      createdAt: now,
      lastSeenAt: now,
    };
    this.users.set(user.id, user);
    return user;
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    return this.users.get(id) ?? null;
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    createdIpHash: string | null;
  }): Promise<SessionRecord> {
    const session: SessionRecord = {
      id: `mem_s_${this.nextSession++}`,
      userId: input.userId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      revokedAt: null,
    };
    this.sessions.set(session.tokenHash, session);
    void input.createdIpHash;
    return session;
  }

  async getSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    return this.sessions.get(tokenHash) ?? null;
  }

  async touchUser(userId: string): Promise<void> {
    const user = this.users.get(userId);
    if (user) {
      user.lastSeenAt = new Date();
    }
  }
}
