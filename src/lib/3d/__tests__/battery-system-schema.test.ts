import { describe, it, expect } from "vitest";
import { BatterySystemSchema } from "../battery-system-schema";
import { data as optimal } from "../fixtures/optimal";
import { data as subOptimal } from "../fixtures/sub-optimal";
import { data as unworkable } from "../fixtures/unworkable";

describe("BatterySystemSchema", () => {
  it("should validate the optimal fixture", () => {
    const result = BatterySystemSchema.safeParse(optimal);
    expect(result.success).toBe(true);
  });

  it("should validate the sub-optimal fixture", () => {
    const result = BatterySystemSchema.safeParse(subOptimal);
    expect(result.success).toBe(true);
  });

  it("should validate the unworkable fixture", () => {
    const result = BatterySystemSchema.safeParse(unworkable);
    expect(result.success).toBe(true);
  });

  it("should reject data missing required project field", () => {
    const invalid = { ...optimal, project: undefined };
    const result = BatterySystemSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it("should reject data missing required cabinet field", () => {
    const invalid = { ...optimal, cabinet: undefined };
    const result = BatterySystemSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it("should reject data with wrong type for battery name", () => {
    const invalid = {
      ...optimal,
      battery: { ...optimal.battery, name: 123 },
    };
    const result = BatterySystemSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it("should reject data with wrong type for cabinet depth", () => {
    const invalid = {
      ...optimal,
      cabinet: { ...optimal.cabinet, depth: "not a number" },
    };
    const result = BatterySystemSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it("should reject data missing layout field", () => {
    const invalid = { ...optimal, layout: undefined };
    const result = BatterySystemSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it("should reject data missing rendering field", () => {
    const invalid = { ...optimal, rendering: undefined };
    const result = BatterySystemSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it("should accept negative remaining dimensions (unworkable config)", () => {
    expect(unworkable.layout.remaining_depth_per_shelf).toBeLessThan(0);
    expect(unworkable.layout.remaining_width_per_shelf).toBeLessThan(0);
    const result = BatterySystemSchema.safeParse(unworkable);
    expect(result.success).toBe(true);
  });
});
