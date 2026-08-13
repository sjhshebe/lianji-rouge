/**
 * 对局持久化存储（M4-01，文档 8.1/8.2）。
 *
 * 职责边界：
 * - 只在结算（SETTLING）时写入，实时房间状态不写 PostgreSQL（文档 8.1）；
 * - 一个事务内写入 runs / run_players / reward_grants（文档 8.2）；
 * - grant_key = `${runId}:${userId}:${rewardType}` 幂等，唯一键冲突时返回已有结果，不重复发奖；
 * - DB 失败抛错由调用方（房间）保留待重试状态（RunStatus.FAILED / 客户端显示"结算处理中"）。
 */

import type { PrismaClient, RunOutcome } from "@prisma/client";

export interface RunPlayerPersistence {
  userId: string;
  characterId: string;
  stats: Record<string, number>;
  rewards: Record<string, number>;
}

export interface PersistRunInput {
  /** 房间码（作为 run id 的稳定来源，重试同局幂等）。 */
  runId: string;
  seed: number;
  difficulty: string;
  outcome: RunOutcome;
  buildVersion: string;
  contentVersion: number;
  startedAt: Date;
  endedAt: Date;
  players: RunPlayerPersistence[];
}

export interface PersistRunResult {
  /** 是否本次新写入（false = 唯一键冲突，已存在，幂等跳过）。 */
  created: boolean;
  runId: string;
}

/** 持久化存储接口（便于测试注入内存实现）。 */
export interface RunStore {
  persistRun(input: PersistRunInput): Promise<PersistRunResult>;
  /** 把奖励记为失败/待重试（DB 失败时房间调用，标记 run 状态）。 */
  markRunFailed(runId: string, errorMessage: string): Promise<void>;
}

/** Prisma/PostgreSQL 实现：事务写入 + grant_key 幂等。 */
export class PrismaRunStore implements RunStore {
  constructor(private readonly prisma: PrismaClient) {}

  async persistRun(input: PersistRunInput): Promise<PersistRunResult> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.run.findUnique({ where: { id: input.runId } });
      if (existing) {
        // 幂等：同局重复结算，返回已有结果（不重复写 reward_grants）
        return { created: false, runId: input.runId };
      }

      await tx.run.create({
        data: {
          id: input.runId,
          seed: input.seed,
          difficulty: input.difficulty,
          status: "COMPLETED",
          outcome: input.outcome,
          buildVersion: input.buildVersion,
          contentVersion: input.contentVersion,
          startedAt: input.startedAt,
          endedAt: input.endedAt,
          players: {
            create: input.players.map((p) => ({
              userId: p.userId,
              characterId: p.characterId,
              stats: p.stats,
              rewards: p.rewards,
            })),
          },
        },
      });

      // 发放货币奖励（MVP：每玩家胜利 +10，参与 +2），grant_key 幂等
      const baseAmount = input.outcome === "VICTORY" ? 10 : 2;
      for (const p of input.players) {
        const grantKey = `${input.runId}:${p.userId}:currency`;
        await tx.rewardGrant.create({
          data: {
            runId: input.runId,
            userId: p.userId,
            grantKey,
            rewardType: "currency",
            amount: baseAmount,
          },
        });
        // 更新档案货币
        await tx.profile.upsert({
          where: { userId: p.userId },
          create: { userId: p.userId, currency: baseAmount },
          update: { currency: { increment: baseAmount } },
        });
      }

      return { created: true, runId: input.runId };
    });
  }

  async markRunFailed(runId: string, errorMessage: string): Promise<void> {
    await this.prisma.run.update({
      where: { id: runId },
      data: { status: "FAILED", retries: { increment: 1 } },
    });
    void errorMessage;
  }
}

/** 内存实现（测试 / 无数据库环境）。 */
export class InMemoryRunStore implements RunStore {
  private runs = new Map<string, PersistRunInput>();
  private failed = new Map<string, string>();

  async persistRun(input: PersistRunInput): Promise<PersistRunResult> {
    if (this.runs.has(input.runId)) {
      return { created: false, runId: input.runId };
    }
    this.runs.set(input.runId, input);
    return { created: true, runId: input.runId };
  }

  async markRunFailed(runId: string, errorMessage: string): Promise<void> {
    this.failed.set(runId, errorMessage);
  }

  getRun(runId: string): PersistRunInput | undefined {
    return this.runs.get(runId);
  }

  getFailed(runId: string): string | undefined {
    return this.failed.get(runId);
  }
}
