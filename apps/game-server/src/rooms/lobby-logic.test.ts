import { describe, expect, it } from "vitest";
import { LobbyLogic, LobbyLogicError } from "./lobby-logic.ts";

function createLogic(options: Partial<{ maxPlayers: number; idleTimeoutMs: number }> = {}) {
  return new LobbyLogic({
    code: "ABC234",
    maxPlayers: options.maxPlayers ?? 4,
    idleTimeoutMs: options.idleTimeoutMs ?? 10 * 60 * 1000,
  });
}

function joinAll(logic: LobbyLogic, n: number): string[] {
  const ids: string[] = [];
  for (let i = 1; i <= n; i++) {
    const id = `s${i}`;
    logic.join(id, { userId: `u${i}`, displayName: `玩家${i}` });
    ids.push(id);
  }
  return ids;
}

describe("LobbyLogic 大厅核心逻辑", () => {
  it("首个加入者为房主", () => {
    const logic = createLogic();
    logic.join("s1", { userId: "u1", displayName: "A" });
    logic.join("s2", { userId: "u2", displayName: "B" });
    expect(logic.hostId).toBe("s1");
    expect(logic.playerCount).toBe(2);
    expect(logic.getPlayer("s1")?.characterId).toBe("ranger");
  });

  it("大厅选角保留角色并只允许已加入玩家在 LOBBY 修改", () => {
    const logic = createLogic();
    logic.join("s1", { userId: "u1", displayName: "A" });
    logic.selectCharacter("s1", "guardian");
    expect(logic.getPlayer("s1")?.characterId).toBe("guardian");
    expect(() => logic.selectCharacter("missing", "ranger")).toThrowError(
      new LobbyLogicError("INVALID_REQUEST"),
    );
  });

  it("满员后拒绝加入", () => {
    const logic = createLogic({ maxPlayers: 2 });
    joinAll(logic, 2);
    expect(() => logic.join("s3", { userId: "u3", displayName: "C" })).toThrowError(
      new LobbyLogicError("ROOM_FULL"),
    );
  });

  it("重复会话拒绝加入", () => {
    const logic = createLogic();
    logic.join("s1", { userId: "u1", displayName: "A" });
    expect(() => logic.join("s1", { userId: "u1", displayName: "A" })).toThrowError(
      new LobbyLogicError("INVALID_REQUEST"),
    );
  });

  it("非 LOBBY 阶段拒绝加入", () => {
    const logic = createLogic();
    joinAll(logic, 2);
    logic.setReady("s1", true);
    logic.setReady("s2", true);
    logic.start("s1");
    expect(logic.currentPhase).toBe("LOADING");
    expect(() => logic.join("s9", { userId: "u9", displayName: "Z" })).toThrowError(
      new LobbyLogicError("GAME_ALREADY_STARTED"),
    );
  });

  it("房主离开后转移给最早加入者", () => {
    const logic = createLogic();
    joinAll(logic, 3);
    expect(logic.hostId).toBe("s1");
    const { newHost } = logic.leave("s1");
    expect(newHost).toBe("s2");
    expect(logic.hostId).toBe("s2");
  });

  it("全部离开返回 empty=true", () => {
    const logic = createLogic();
    const ids = joinAll(logic, 2);
    for (const id of ids) {
      logic.leave(id);
    }
    expect(logic.playerCount).toBe(0);
    expect(logic.hostId).toBeNull();
  });

  it("未全员准备时房主开始被拒", () => {
    const logic = createLogic();
    joinAll(logic, 2);
    logic.setReady("s1", true);
    expect(() => logic.start("s1")).toThrowError(new LobbyLogicError("INVALID_REQUEST"));
  });

  it("非房主请求开始被拒", () => {
    const logic = createLogic();
    joinAll(logic, 2);
    logic.setReady("s1", true);
    logic.setReady("s2", true);
    expect(() => logic.start("s2")).toThrowError(new LobbyLogicError("NOT_HOST"));
  });

  it("全员准备后房主开始：LOBBY→LOADING", () => {
    const logic = createLogic();
    joinAll(logic, 2);
    logic.setReady("s1", true);
    logic.setReady("s2", true);
    logic.start("s1");
    expect(logic.currentPhase).toBe("LOADING");
  });

  it("全员 loaded 后进入 IN_GAME", () => {
    const logic = createLogic();
    joinAll(logic, 2);
    logic.setReady("s1", true);
    logic.setReady("s2", true);
    logic.start("s1");
    logic.markLoaded("s1");
    expect(logic.currentPhase).toBe("LOADING");
    logic.markLoaded("s2");
    expect(logic.currentPhase).toBe("IN_GAME");
  });

  it("LOADING 阶段重复 markLoaded 不改变阶段", () => {
    const logic = createLogic();
    joinAll(logic, 1);
    logic.setReady("s1", true);
    logic.start("s1");
    logic.markLoaded("s1");
    expect(logic.currentPhase).toBe("IN_GAME");
    logic.markLoaded("s1");
    expect(logic.currentPhase).toBe("IN_GAME");
  });

  it("LOADING 阶段玩家离开后，已加载的剩余玩家可以推进", () => {
    const logic = createLogic();
    joinAll(logic, 2);
    logic.setReady("s1", true);
    logic.setReady("s2", true);
    logic.start("s1");
    logic.markLoaded("s1");
    logic.leave("s2");
    expect(logic.allLoaded).toBe(true);
    logic.advanceLoadedPlayers();
    expect(logic.currentPhase).toBe("IN_GAME");
  });

  it("空闲超时判定", () => {
    const logic = createLogic({ idleTimeoutMs: 1000 });
    expect(logic.isIdle(Date.now() + 2000)).toBe(true);
    expect(logic.isIdle(Date.now() + 500)).toBe(false);
    logic.touch(Date.now() + 2000); // 活动刷新
    expect(logic.isIdle(Date.now() + 2500)).toBe(false);
  });

  it("close 后拒绝一切操作", () => {
    const logic = createLogic();
    joinAll(logic, 1);
    logic.close();
    expect(logic.isDisposed).toBe(true);
    expect(logic.playerCount).toBe(0);
    expect(() => logic.join("s2", { userId: "u2", displayName: "B" })).toThrowError(
      new LobbyLogicError("GAME_ALREADY_STARTED"),
    );
    expect(() => logic.setReady("s1", true)).toThrowError(
      new LobbyLogicError("GAME_ALREADY_STARTED"),
    );
  });

  it("beginSettling：IN_GAME→SETTLING", () => {
    const logic = createLogic();
    joinAll(logic, 1);
    logic.setReady("s1", true);
    logic.start("s1");
    logic.markLoaded("s1");
    expect(logic.currentPhase).toBe("IN_GAME");
    logic.beginSettling();
    expect(logic.currentPhase).toBe("SETTLING");
  });
});
