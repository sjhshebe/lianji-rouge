import { beforeEach, describe, expect, it } from "vitest";
import { InMemoryRunStore, type PersistRunInput } from "./run-store.ts";

function makeInput(overrides: Partial<PersistRunInput> = {}): PersistRunInput {
  return {
    runId: "ABC123",
    seed: 42,
    difficulty: "normal",
    outcome: "VICTORY",
    buildVersion: "v0.2.0-m4",
    contentVersion: 3,
    startedAt: new Date("2026-08-13T00:00:00Z"),
    endedAt: new Date("2026-08-13T00:18:00Z"),
    players: [
      { userId: "u1", characterId: "ranger", stats: { kills: 5 }, rewards: { currency: 10 } },
      { userId: "u2", characterId: "guardian", stats: { kills: 3 }, rewards: { currency: 10 } },
    ],
    ...overrides,
  };
}

describe("对局持久化存储（M4-01，文档 8.1/8.2）", () => {
  let store: InMemoryRunStore;

  beforeEach(() => {
    store = new InMemoryRunStore();
  });

  it("首次写入返回 created=true 并保存对局", async () => {
    const result = await store.persistRun(makeInput());
    expect(result.created).toBe(true);
    expect(result.runId).toBe("ABC123");
    expect(store.getRun("ABC123")?.outcome).toBe("VICTORY");
  });

  it("同 runId 重复结算幂等：返回 created=false，不覆盖已有数据", async () => {
    const first = await store.persistRun(makeInput({ outcome: "VICTORY" }));
    expect(first.created).toBe(true);
    const second = await store.persistRun(makeInput({ outcome: "DEFEAT" }));
    expect(second.created).toBe(false);
    // 幂等：保留首次结果，不被第二次覆盖
    expect(store.getRun("ABC123")?.outcome).toBe("VICTORY");
  });

  it("不同 runId 的结算互不影响", async () => {
    await store.persistRun(makeInput({ runId: "AAA" }));
    const second = await store.persistRun(makeInput({ runId: "BBB" }));
    expect(second.created).toBe(true);
    expect(store.getRun("AAA")).toBeDefined();
    expect(store.getRun("BBB")).toBeDefined();
  });

  it("markRunFailed 记录失败并可在重试后恢复", async () => {
    await store.markRunFailed("ABC123", "connection lost");
    expect(store.getFailed("ABC123")).toBe("connection lost");
    // 重试成功
    const result = await store.persistRun(makeInput());
    expect(result.created).toBe(true);
  });
});
