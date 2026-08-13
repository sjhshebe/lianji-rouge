import { describe, expect, it } from "vitest";
import {
  AxisValueSchema,
  DisplayNameSchema,
  FiniteNumberSchema,
  RoomCodeSchema,
} from "../index.js";

describe("DisplayNameSchema", () => {
  it("接受正常昵称", () => {
    expect(DisplayNameSchema.safeParse("游侠").success).toBe(true);
    expect(DisplayNameSchema.safeParse("a".repeat(20)).success).toBe(true);
  });

  it("边界：1 个字符合法，0 个字符非法", () => {
    expect(DisplayNameSchema.safeParse("a").success).toBe(true);
    expect(DisplayNameSchema.safeParse("").success).toBe(false);
  });

  it("非法：超过 20 字符", () => {
    expect(DisplayNameSchema.safeParse("a".repeat(21)).success).toBe(false);
  });

  it("非法：非字符串与含控制字符", () => {
    expect(DisplayNameSchema.safeParse(42).success).toBe(false);
    expect(DisplayNameSchema.safeParse("bad\u0000name").success).toBe(false);
    expect(DisplayNameSchema.safeParse("bad\u007fname").success).toBe(false);
    expect(DisplayNameSchema.safeParse("line\nbreak").success).toBe(false);
  });
});

describe("RoomCodeSchema", () => {
  it("接受 6-8 位且不含 0/O/1/I 的码", () => {
    expect(RoomCodeSchema.safeParse("ABC234").success).toBe(true);
    expect(RoomCodeSchema.safeParse("ABCDEFGH").success).toBe(true);
  });

  it("非法：包含易混淆字符 0/O/1/I", () => {
    expect(RoomCodeSchema.safeParse("AB0CDE").success).toBe(false);
    expect(RoomCodeSchema.safeParse("AB1CDE").success).toBe(false);
    expect(RoomCodeSchema.safeParse("ABOCDE").success).toBe(false);
    expect(RoomCodeSchema.safeParse("ABICDE").success).toBe(false);
  });

  it("非法：长度越界与小写", () => {
    expect(RoomCodeSchema.safeParse("ABC12").success).toBe(false);
    expect(RoomCodeSchema.safeParse("ABCDEFGHI").success).toBe(false);
    expect(RoomCodeSchema.safeParse("abcdef").success).toBe(false);
  });
});

describe("AxisValueSchema（输入帧轴向）", () => {
  it("接受 -1..1 的有限数", () => {
    expect(AxisValueSchema.safeParse(-1).success).toBe(true);
    expect(AxisValueSchema.safeParse(0).success).toBe(true);
    expect(AxisValueSchema.safeParse(1).success).toBe(true);
  });

  it("非法：越界值", () => {
    expect(AxisValueSchema.safeParse(1.001).success).toBe(false);
    expect(AxisValueSchema.safeParse(-1.5).success).toBe(false);
  });

  it("非法：NaN 与 Infinity", () => {
    expect(AxisValueSchema.safeParse(Number.NaN).success).toBe(false);
    expect(AxisValueSchema.safeParse(Number.POSITIVE_INFINITY).success).toBe(false);
    expect(AxisValueSchema.safeParse(Number.NEGATIVE_INFINITY).success).toBe(false);
  });
});

describe("FiniteNumberSchema", () => {
  it("拒绝非有限数", () => {
    expect(FiniteNumberSchema.safeParse(Number.NaN).success).toBe(false);
    expect(FiniteNumberSchema.safeParse(Number.POSITIVE_INFINITY).success).toBe(false);
  });
});
