// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearReconnectState,
  loadReconnectState,
  saveReconnectState,
} from "./reconnect-storage.js";

describe("重连令牌存储（M1-08）", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("save 后可 load 回读", () => {
    saveReconnectState({
      roomCode: "ABCDEF",
      userId: "u1",
      reconnectionToken: "ABCDEF:token123",
    });
    expect(loadReconnectState()).toEqual({
      roomCode: "ABCDEF",
      userId: "u1",
      reconnectionToken: "ABCDEF:token123",
    });
  });

  it("无存储时返回 null", () => {
    expect(loadReconnectState()).toBeNull();
  });

  it("损坏 JSON 返回 null", () => {
    window.sessionStorage.setItem("roguelink:reconnect", "{broken");
    expect(loadReconnectState()).toBeNull();
  });

  it("字段缺失返回 null", () => {
    window.sessionStorage.setItem("roguelink:reconnect", JSON.stringify({ roomCode: "X" }));
    expect(loadReconnectState()).toBeNull();
  });

  it("userId 可为空（join 后首次同步前可能未拿到）", () => {
    saveReconnectState({ roomCode: "ABCDEF", userId: "", reconnectionToken: "ABCDEF:t" });
    expect(loadReconnectState()?.reconnectionToken).toBe("ABCDEF:t");
  });

  it("clear 后返回 null", () => {
    saveReconnectState({
      roomCode: "ABCDEF",
      userId: "u1",
      reconnectionToken: "ABCDEF:token123",
    });
    clearReconnectState();
    expect(loadReconnectState()).toBeNull();
  });
});
