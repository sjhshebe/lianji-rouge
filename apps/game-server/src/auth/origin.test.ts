import { describe, expect, it } from "vitest";
import { originGuard } from "./origin.js";
import type { NextFunction, Request, Response } from "express";

function mockReq(method: string, headers: Record<string, string> = {}): Request {
  return {
    method,
    headers,
  } as unknown as Request;
}

function mockRes(): { res: Response; getStatus: () => number; body: unknown } {
  const state = { status: 200, body: undefined as unknown };
  const res = {
    status(code: number) {
      state.status = code;
      return res;
    },
    json(body: unknown) {
      state.body = body;
      return res;
    },
  } as unknown as Response;
  return { res, getStatus: () => state.status, body: state.body };
}

const ALLOWED = ["http://localhost:5173", "http://localhost:8080"];
const guard = originGuard(ALLOWED);

function runGuard(req: Request): { status: number; calledNext: boolean } {
  let calledNext = false;
  const next: NextFunction = () => {
    calledNext = true;
  };
  const { res, getStatus } = mockRes();
  guard(req, res, next);
  return { status: getStatus(), calledNext };
}

describe("originGuard", () => {
  it("放行 GET（非写方法不校验）", () => {
    const r = runGuard(mockReq("GET"));
    expect(r.calledNext).toBe(true);
  });

  it("放行白名单内的写请求", () => {
    const r = runGuard(mockReq("POST", { origin: "http://localhost:5173" }));
    expect(r.calledNext).toBe(true);
  });

  it("拒绝白名单外的写请求", () => {
    const r = runGuard(mockReq("POST", { origin: "https://evil.example" }));
    expect(r.calledNext).toBe(false);
    expect(r.status).toBe(403);
  });

  it("写请求无 Origin 时回退 Referer", () => {
    const ok = runGuard(mockReq("POST", { referer: "http://localhost:8080/page" }));
    expect(ok.calledNext).toBe(true);
    const bad = runGuard(mockReq("POST", { referer: "https://evil.example/page" }));
    expect(bad.calledNext).toBe(false);
    expect(bad.status).toBe(403);
  });

  it("写请求无 Origin 且无 Referer 时拒绝", () => {
    const r = runGuard(mockReq("POST"));
    expect(r.calledNext).toBe(false);
    expect(r.status).toBe(403);
  });

  it("PUT/PATCH/DELETE 同样校验", () => {
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      const r = runGuard(mockReq(method, { origin: "http://localhost:5173" }));
      expect(r.calledNext).toBe(true);
    }
  });
});
