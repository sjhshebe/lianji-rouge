export interface GuestSession {
  userId: string;
  displayName: string;
}

export interface RoomInfo {
  code: string;
  phase: "LOBBY" | "LOADING" | "IN_GAME" | "SETTLING" | "CLOSED";
  playerCount: number;
  maxPlayers: number;
}

interface ErrorPayload {
  error?: { code?: string; message?: string };
}

export class LobbyApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "LobbyApiError";
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "include",
    ...init,
    headers: {
      "content-type": "application/json",
      ...init?.headers,
    },
  });
  const body = (await response.json().catch(() => ({}))) as T & ErrorPayload;
  if (!response.ok) {
    throw new LobbyApiError(
      body.error?.code ?? "INVALID_REQUEST",
      body.error?.message ?? `Request failed (${response.status})`,
      response.status,
    );
  }
  return body;
}

export async function ensureGuestSession(displayName: string): Promise<GuestSession> {
  return requestJson<GuestSession>("/api/v1/sessions/guest", {
    method: "POST",
    body: JSON.stringify({ displayName }),
  });
}

export async function createRoom(): Promise<{ code: string }> {
  return requestJson<{ code: string }>("/api/v1/rooms", {
    method: "POST",
    body: "{}",
  });
}

export async function getRoomInfo(code: string): Promise<RoomInfo> {
  return requestJson<RoomInfo>(`/api/v1/rooms/${encodeURIComponent(code.toUpperCase())}`);
}

export async function reserveSeat(code: string): Promise<{ reservationToken: string }> {
  return requestJson<{ reservationToken: string }>(
    `/api/v1/rooms/${encodeURIComponent(code.toUpperCase())}/reservations`,
    { method: "POST", body: "{}" },
  );
}
