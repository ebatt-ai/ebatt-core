/**
 * EBATT-786 (PRD Z2): the load-profile sampler counts a load on the engine's
 * half-open interval [startTime, endTime), plus a closing sample at the cycle
 * end. Before EBATT-786 two loads that touch at minute 480 were both counted
 * there, and the "Peak Power" caption printed their sum.
 */
import { describe, it, expect } from "vitest";
import {
  buildLoadProfile,
  isLoadActiveAt,
  type ProfileLoad,
} from "@/lib/calculations/shared/load-profile";

function load(power: number, startTime: number, endTime: number, description = ""): ProfileLoad {
  return { power, startTime, endTime, description };
}

const TOUCHING: ProfileLoad[] = [load(1.25, 0, 480), load(3.75, 480, 540)];

function totals(loads: readonly ProfileLoad[]): number[] {
  return buildLoadProfile(loads).map((p) => p.total);
}

describe("buildLoadProfile — half-open load intervals (EBATT-786)", () => {
  it("1. should count only the starting load at the minute two loads touch", () => {
    const points = buildLoadProfile(TOUCHING);
    expect(points).toHaveLength(541);
    expect(points[479].total).toBe(1.25);
    expect(points[480].total).toBe(3.75);
    expect(points[480].load0).toBe(0);
    expect(points[480].load1).toBe(3.75);
  });

  it("2. should report 3.75 kW as the largest total, printing 3.8, and no 5 kW sample", () => {
    const all = totals(TOUCHING);
    const peak = Math.max(...all);
    expect(peak).toBe(3.75);
    expect(peak.toFixed(1)).toBe("3.8");
    expect(all).not.toContain(5);
  });

  it("3. should keep the closing sample for a load that ends with the cycle", () => {
    const points = buildLoadProfile(TOUCHING);
    expect(points[540].total).toBe(3.75);
  });

  it("4. should chart a single load exactly as the closed-interval sampler did", () => {
    const all = totals([load(10, 0, 60)]);
    expect(all).toHaveLength(61);
    expect(all.every((total) => total === 10)).toBe(true);
  });

  it("5. should stop a load that ends before the cycle end at its end minute", () => {
    const points = buildLoadProfile([load(2, 0, 30), load(1, 0, 60)]);
    expect(points[29].total).toBe(3);
    expect(points[30].total).toBe(1);
  });

  it("6. should never count a zero-length load", () => {
    const all = totals([load(5, 30, 30), load(1, 0, 60)]);
    expect(Math.max(...all)).toBe(1);
  });

  it("7. should return no samples for no loads or a cycle that ends at 0", () => {
    expect(buildLoadProfile([])).toEqual([]);
    expect(buildLoadProfile([load(5, 0, 0), load(2, 0, 0)])).toEqual([]);
  });

  it("8. should not mutate its input and should name a load only while it is active", () => {
    const loads = [load(2, 0, 30, "Pump"), load(1, 30, 60)];
    const before = structuredClone(loads);
    const points = buildLoadProfile(loads);
    expect(loads).toEqual(before);

    expect(points[10].loadName0).toBe("Pump");
    expect(points[10]).not.toHaveProperty("loadName1");
    expect(points[40]).not.toHaveProperty("loadName0");
    expect(points[40].loadName1).toBe("Load 2");
  });

  it("10. should count a fractional-start load that ends with the cycle only at the closing sample", () => {
    const points = buildLoadProfile([load(1, 0, 540), load(10, 539.5, 540)]);
    expect(points[539].total).toBe(1);
    expect(points[540].total).toBe(11);
  });
});

describe("isLoadActiveAt — truth table (EBATT-786)", () => {
  const first = load(1.25, 0, 480);
  const last = load(3.75, 480, 540);
  const CYCLE_END = 540;

  it("9a. should count a load at its start minute", () => {
    expect(isLoadActiveAt(last, 480, CYCLE_END)).toBe(true);
  });

  it("9b. should not count a load at its end minute when that is before the cycle end", () => {
    expect(isLoadActiveAt(first, 480, CYCLE_END)).toBe(false);
  });

  it("9c. should count a load at its end minute when that is the cycle end", () => {
    expect(isLoadActiveAt(last, 540, CYCLE_END)).toBe(true);
  });
});
