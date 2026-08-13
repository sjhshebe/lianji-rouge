// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App.js";
import type { LobbyState } from "./bridge/events.js";
import { saveReconnectState } from "./net/reconnect-storage.js";

interface LobbyStateEmitter {
  emit(event: "net:lobby_state", payload: LobbyState): void;
}

const harness = vi.hoisted(() => ({
  bridge: null as LobbyStateEmitter | null,
}));

const network = vi.hoisted(() => ({
  join: vi.fn(),
  joinSolo: vi.fn(),
  tryReconnect: vi.fn(),
  sendInput: vi.fn(),
  setReady: vi.fn(),
  selectCharacter: vi.fn(),
  chooseUpgrade: vi.fn(),
  triggerActiveSkill: vi.fn(),
  interact: vi.fn(),
  startGame: vi.fn(),
  sendLoaded: vi.fn(),
  leave: vi.fn(),
  sessionId: "session-local",
}));

vi.mock("./net/network.js", () => ({
  createNetworkClient: vi.fn(({ bridge }: { bridge: LobbyStateEmitter }) => {
    harness.bridge = bridge;
    return network;
  }),
}));

vi.mock("./pages/GamePage.js", () => ({
  GamePage: () => <div>GAME VIEW</div>,
}));

function renderApp(): { container: HTMLElement; root: Root } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(<App />));
  return { container, root };
}

function button(container: HTMLElement, text: string): HTMLButtonElement {
  const match = [...container.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes(text),
  );
  if (!(match instanceof HTMLButtonElement)) throw new Error(`button not found: ${text}`);
  return match;
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, "", "/");
  vi.clearAllMocks();
  harness.bridge = null;
  network.joinSolo.mockResolvedValue("solo-room");
  network.tryReconnect.mockResolvedValue(false);
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("App entrance flow", () => {
  it("shows the main menu at the root without opening a network room", () => {
    const { container, root } = renderApp();
    expect(container.textContent).toContain("开始游戏");
    expect(container.textContent).toContain("单人游戏");
    expect(container.textContent).toContain("多人游戏");
    expect(network.join).not.toHaveBeenCalled();
    expect(network.joinSolo).not.toHaveBeenCalled();
    expect(network.tryReconnect).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it("prefills an invitation and strips legacy seatToken without joining", () => {
    window.history.replaceState({}, "", "/?roomCode=7k4p9x&seatToken=secret");
    const { container, root } = renderApp();
    const input = container.querySelector<HTMLInputElement>('input[maxlength="8"]');
    expect(input?.value).toBe("7K4P9X");
    expect(window.location.search).toBe("?roomCode=7k4p9x");
    expect(network.join).not.toHaveBeenCalled();
    expect(network.tryReconnect).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it("does not let stale reconnect credentials override an invitation", () => {
    saveReconnectState({
      roomCode: "OLDROOM",
      userId: "old-user",
      reconnectionToken: "OLDROOM:token",
    });
    window.history.replaceState({}, "", "/?roomCode=7k4p9x");
    const { container, root } = renderApp();
    const input = container.querySelector<HTMLInputElement>('input[maxlength="8"]');
    expect(input?.value).toBe("7K4P9X");
    expect(network.tryReconnect).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it("recovers only from this tab's private reconnect token", async () => {
    saveReconnectState({
      roomCode: "ABCDEF",
      userId: "user-1",
      reconnectionToken: "ABCDEF:token",
    });
    network.tryReconnect.mockResolvedValue(true);
    const { root } = renderApp();
    await act(async () => {
      await Promise.resolve();
    });
    expect(network.tryReconnect).toHaveBeenCalledWith("ABCDEF");
    act(() => root.unmount());
    expect(network.leave).toHaveBeenCalledOnce();
  });

  it("lets a solo player choose a character before readying and starting", async () => {
    const { container, root } = renderApp();
    const input = container.querySelector<HTMLInputElement>('input[maxlength="20"]');
    if (!input) throw new Error("nickname input not found");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    act(() => {
      setter?.call(input, "独行者");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      button(container, "单人游戏").click();
      await Promise.resolve();
    });
    expect(network.joinSolo).toHaveBeenCalledWith("独行者");
    expect(network.setReady).not.toHaveBeenCalled();
    expect(network.startGame).not.toHaveBeenCalled();

    act(() => {
      harness.bridge?.emit("net:lobby_state", {
        code: "solo-room",
        phase: "LOBBY",
        hostId: "session-local",
        localSessionId: "session-local",
        players: [
          {
            sessionId: "session-local",
            displayName: "独行者",
            ready: false,
            connected: true,
            characterId: "ranger",
          },
        ],
      });
    });

    expect(container.textContent).toContain("选择角色");
    expect(container.textContent).toContain("游侠");
    expect(container.textContent).toContain("守卫");
    expect(container.textContent).not.toContain("房间码");

    act(() => button(container, "守卫").click());
    expect(network.selectCharacter).toHaveBeenCalledWith("guardian");
    expect(network.setReady).not.toHaveBeenCalled();

    act(() => button(container, "开始远征").click());
    expect(network.setReady).toHaveBeenCalledWith(true);
    expect(network.startGame).toHaveBeenCalledOnce();
    act(() => root.unmount());
  });
});
