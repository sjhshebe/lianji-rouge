import { describe, expect, it } from "vitest";
import { computeDirectionInput, inputsEqual, KEY_LEFT, KEY_RIGHT, KEY_UP } from "./input.js";

describe("computeDirectionInput", () => {
  it("空输入 → 全 false", () => {
    expect(computeDirectionInput(new Set())).toEqual({
      up: false,
      down: false,
      left: false,
      right: false,
    });
  });

  it("WASD 映射正确", () => {
    const input = computeDirectionInput(new Set([KEY_UP, KEY_RIGHT]));
    expect(input).toEqual({ up: true, down: false, left: false, right: true });
  });

  it("未知按键忽略", () => {
    const input = computeDirectionInput(new Set(["X", "Z", KEY_LEFT]));
    expect(input).toEqual({ up: false, down: false, left: true, right: false });
  });

  it("支持自定义键位映射", () => {
    const input = computeDirectionInput(new Set(["ArrowUp"]), {
      up: "ArrowUp",
      down: "ArrowDown",
      left: "ArrowLeft",
      right: "ArrowRight",
    });
    expect(input).toEqual({ up: true, down: false, left: false, right: false });
  });

  it("inputEqual 正确判断相同与差异", () => {
    const a = { up: false, down: true, left: false, right: false };
    const b = { up: false, down: true, left: false, right: false };
    const c = { up: false, down: true, left: false, right: true };
    expect(inputsEqual(a, b)).toBe(true);
    expect(inputsEqual(a, c)).toBe(false);
  });
});
