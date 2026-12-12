import { describe, it, expect } from "vitest";
import { wattsToAmps } from "@/lib/calculations/shared/load-power-conversion";

describe("wattsToAmps (#41)", () => {
  it("computes amps = W / V for a DC load at 48 V", () => {
    expect(wattsToAmps(500, 48)).toBeCloseTo(10.4167, 4);
  });

  it("returns 0 for 0 W input", () => {
    expect(wattsToAmps(0, 48)).toBe(0);
  });

  it("throws RangeError when voltage is 0", () => {
    expect(() => wattsToAmps(500, 0)).toThrow(RangeError);
  });

  it("throws RangeError when voltage is negative", () => {
    expect(() => wattsToAmps(500, -12)).toThrow(RangeError);
  });

  it("throws RangeError when voltage is NaN", () => {
    expect(() => wattsToAmps(500, NaN)).toThrow(RangeError);
  });

  it("handles fractional voltages (e.g. 1.8 V/cell × 24 = 43.2 V)", () => {
    expect(wattsToAmps(432, 43.2)).toBeCloseTo(10, 4);
  });
});
