import { describe, expect, it } from "vitest";
import { APP_VERSION, formatAppTitle } from "./utils.js";

describe("formatAppTitle", () => {
  it("默认使用 APP_VERSION", () => {
    expect(formatAppTitle()).toBe(`RogueLink v${APP_VERSION}`);
  });

  it("支持传入自定义版本号", () => {
    expect(formatAppTitle("1.2.3")).toBe("RogueLink v1.2.3");
  });
});
