// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LobbyPage } from "./LobbyPage.js";

function renderLobby(element: React.ReactNode): { container: HTMLElement; root: Root } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return { container, root };
}

function clickByText(container: HTMLElement, text: string): void {
  const button = [...container.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes(text),
  );
  if (!button) throw new Error(`button not found: ${text}`);
  act(() => button.click());
}

function change(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("LobbyPage", () => {
  it("shows all primary destinations on the home view and exposes language switching", () => {
    const onLocaleChange = vi.fn();
    const { container, root } = renderLobby(
      <LobbyPage initialNickname="Ranger" onLocaleChange={onLocaleChange} />,
    );

    expect(container.textContent).toContain("开始游戏");
    expect(container.textContent).toContain("单人游戏");
    expect(container.textContent).toContain("多人游戏");
    expect(container.textContent).toContain("加入房间");
    expect(container.textContent).toContain("设置");

    clickByText(container, "English");
    expect(onLocaleChange).toHaveBeenCalledWith("en");
    act(() => root.unmount());
  });

  it("prefills invitation codes without automatically joining", () => {
    const onJoinRoom = vi.fn();
    const { container, root } = renderLobby(
      <LobbyPage
        view="join"
        initialRoomCode="7k4p9x"
        initialNickname="Ranger"
        onJoinRoom={onJoinRoom}
      />,
    );

    const code = container.querySelector<HTMLInputElement>('input[maxlength="8"]');
    expect(code?.value).toBe("7K4P9X");
    expect(container.textContent).toContain("确认后才会加入");
    expect(onJoinRoom).not.toHaveBeenCalled();

    clickByText(container, "继续");
    expect(onJoinRoom).toHaveBeenCalledWith({ roomCode: "7K4P9X", nickname: "Ranger" });
    act(() => root.unmount());
  });

  it("normalizes controlled room-code input and reports it to App", () => {
    const onRoomCodeChange = vi.fn();
    const { container, root } = renderLobby(
      <LobbyPage view="join" roomCode="" nickname="Ranger" onRoomCodeChange={onRoomCodeChange} />,
    );
    const code = container.querySelector<HTMLInputElement>('input[maxlength="8"]');
    if (!code) throw new Error("room code input not found");

    change(code, "o1-abcd239z");
    expect(onRoomCodeChange).toHaveBeenCalledWith("ABCD239Z");
    act(() => root.unmount());
  });

  it("keeps setting changes in a draft and emits the complete value on save", () => {
    const onSaveSettings = vi.fn();
    const { container, root } = renderLobby(
      <LobbyPage view="settings" onSaveSettings={onSaveSettings} />,
    );
    const master = container.querySelector<HTMLInputElement>('input[type="range"]');
    if (!master) throw new Error("master volume slider not found");

    change(master, "35");
    expect(onSaveSettings).not.toHaveBeenCalled();
    clickByText(container, "保存设置");
    expect(onSaveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ masterVolume: 35, quality: "high", screenShake: true }),
    );
    act(() => root.unmount());
  });
});
