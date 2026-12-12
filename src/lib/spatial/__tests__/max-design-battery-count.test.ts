/**
 * EBATT-276 (#342) Sprint 1 — guards the single Design Studio battery-count cap.
 *
 * Pure unit test (no React, no fetch — Workers-safe) that proves the constant,
 * the Zod runtime bound, and the engine clamp are all wired to the SAME source
 * of truth (`MAX_DESIGN_BATTERY_COUNT`) rather than a stale `200` literal.
 */
import { describe, expect, it } from "vitest";
import { MAX_DESIGN_BATTERY_COUNT } from "../constants";
import { optimizationInputSchema } from "../schemas";
import { chargerInclusiveCount } from "@/app/room-layout-3d/sector-wiring";

/** A valid optimization input; tests override only `batteryCount`. */
const baseInput = {
  room: { length: 10, width: 8, height: 3, doors: [], obstacles: [] },
  batteryWidth: 0.6,
  batteryDepth: 0.4,
  batteryHeight: 0.2,
  systemVoltage: 48,
};

describe("MAX_DESIGN_BATTERY_COUNT", () => {
  it("is 2000 (guards against accidental edits)", () => {
    expect(MAX_DESIGN_BATTERY_COUNT).toBe(2000);
  });
});

describe("optimizationInputSchema.batteryCount bound", () => {
  it("accepts batteryCount at the cap (2000)", () => {
    const result = optimizationInputSchema.safeParse({
      ...baseInput,
      batteryCount: MAX_DESIGN_BATTERY_COUNT,
    });
    expect(result.success).toBe(true);
  });

  it("rejects batteryCount one over the cap (2001)", () => {
    const result = optimizationInputSchema.safeParse({
      ...baseInput,
      batteryCount: MAX_DESIGN_BATTERY_COUNT + 1,
    });
    expect(result.success).toBe(false);
  });
});

describe("sector-wiring chargerInclusiveCount clamp", () => {
  it("clamps an over-cap rack count to MAX_DESIGN_BATTERY_COUNT", () => {
    expect(chargerInclusiveCount(5000, false)).toBe(MAX_DESIGN_BATTERY_COUNT);
  });

  it("clamps cap + charger (2000 + 1) down to the cap", () => {
    expect(chargerInclusiveCount(MAX_DESIGN_BATTERY_COUNT, true)).toBe(MAX_DESIGN_BATTERY_COUNT);
  });

  it("passes an in-range count through unchanged", () => {
    expect(chargerInclusiveCount(100, true)).toBe(101);
  });
});
