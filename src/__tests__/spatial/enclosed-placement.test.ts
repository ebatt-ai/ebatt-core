/**
 * EBATT-629 (ENCLCLEAR) Sprint 3 — back-to-wall placement for a declared plain body (enclosed-placement.ts).
 * Expected values are hand-derived from the NEC 2023 Table 110.26(A)(1) Condition-3 row (EBATT-811): 48 V pitch =
 * 0.6 + 0.914 = 1.514, 125 V working space 0.914. A mismatch is a defect or a table error — never re-pin to the
 * output.
 */
import { describe, expect, it } from "vitest";
import { enclosedSlots, optimizeEnclosedLayout } from "@/lib/spatial/enclosed-placement";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import type { LayoutCandidate, LayoutOptimizationInput } from "@/lib/spatial/types";

const R8 = { length: 8, width: 6, height: 3 };
const BAL = { spaceUtilization: 0.4, accessibility: 0.3, compliance: 0.3 }; // sector-presets.ts "balanced"
const DECL = { kind: "enclosed" } as const;
const G1: LayoutOptimizationInput = { room: R8, batteryWidth: 0.6, batteryDepth: 0.6, batteryHeight: 1.2,
  batteryCount: 6, systemVoltage: 48, weights: BAL };
const WIDE: LayoutOptimizationInput = { ...G1, batteryWidth: 0.8, batteryCount: 3, batteryUnits: DECL };

const xy = (c: LayoutCandidate | null | undefined): number[][] => (c?.positions ?? []).map((p) => [p.x, p.y]);
const close = (a: number, b: number): boolean => Math.abs(a - b) <= 0.001;

describe("EBATT-629 S3: optimizeEnclosedLayout", () => {
  const g1 = optimizeEnclosedLayout({ ...G1, batteryUnits: DECL });

  it("1. places G1 as one abutting row at the rear wall, scored on wall adjacency, with no open-rack violations", () => {
    const best = g1.bestCandidate;
    expect(best?.positions.every((p) => close(p.y, 0.1) && p.rowIndex === 0)).toBe(true);
    expect(best?.positions.map((p) => p.x)).toEqual([0.1, 0.7, 1.3, 1.9, 2.5, 3.1]);
    expect(best?.isValid).toBe(true);
    expect(best?.scores.wallAdjacency).toBe(1);
    const types = g1.candidates.flatMap((c) => c.violations.map((v) => v.type));
    expect(types).not.toContain("maintenance_access");
    expect(types).not.toContain("aisle_width");
  });

  it("2. gives a square unit one facing and a 0.8 × 0.6 unit an east facing back-to-wall at x = 0.1", () => {
    expect(g1.candidates.every((c) => c.effectiveRackWidth === c.effectiveRackDepth)).toBe(true);
    expect(g1.candidates.some((c) => c.positions.every((p) => close(p.x, 0.1)))).toBe(false);
    const east = optimizeEnclosedLayout(WIDE).candidates.filter((c) => c.effectiveRackWidth === 0.6);
    expect(east.length).toBeGreaterThan(0);
    expect(east.every((c) => c.positions.every((p) => [0.1, 0.9, 1.7].some((y) => close(p.y, y))))).toBe(true);
    expect(xy(east.find((c) => c.scores.wallAdjacency === 1))).toEqual([[0.1, 0.1], [0.1, 0.9], [0.1, 1.7]]);
  });

  it("3. steps rows by unit depth + front working space and drops a row whose front space leaves the room", () => {
    const at48 = enclosedSlots({ length: 8, width: 6 }, 0.6, 0.6, false, 48);
    expect([...new Set(at48.map((p) => p.y))]).toEqual([0.1, 1.614, 3.128]);
    expect(at48.filter((p) => p.rowIndex === 0)).toHaveLength(13);
    const at125 = enclosedSlots({ length: 8, width: 6 }, 0.6, 0.6, false, 125);
    // 125 V is the same 0.914 m Condition-3 cell as 48 V, so both voltages now share the pitch.
    expect([...new Set(at125.map((p) => p.y))]).toEqual([0.1, 1.614, 3.128]);
    expect(at125.filter((p) => p.rowIndex === 0)).toHaveLength(13);
  });

  it("4. returns no candidate when row 0 does not fit, and only front working-space violations when its front is short", () => {
    const shallow = optimizeEnclosedLayout({ ...G1, room: { length: 3, width: 0.6, height: 3 }, batteryUnits: DECL });
    expect(shallow.candidates).toEqual([]);
    expect(shallow.bestCandidate).toBeNull();
    const short = optimizeEnclosedLayout({ ...G1, room: { length: 3, width: 1.2, height: 3 }, batteryCount: 2,
      batteryUnits: DECL }).bestCandidate;
    expect(short?.positions.every((p) => p.rowIndex === 0)).toBe(true);
    expect(short?.violations.some((v) => v.standard === "IEEE-484")).toBe(true);
    expect(short?.violations.every((v) => v.type === "working_space")).toBe(true);
  });

  it("5. fills nearest-first from the first slot: row-1 slot 0 comes before row-0 slot 3", () => {
    const nearest = g1.candidates.find((c) => (c.scores.wallAdjacency ?? 1) < 1);
    expect(xy(nearest)).toEqual([[0.1, 0.1], [0.7, 0.1], [1.3, 0.1], [0.1, 1.614], [0.7, 1.614], [1.9, 0.1]]);
    expect(nearest?.scores.wallAdjacency).toBe(0.667);
  });

  it("6. dedupes identical slot orders: count 1 gives one candidate per facing", () => {
    expect(optimizeEnclosedLayout({ ...WIDE, batteryCount: 1 }).candidates).toHaveLength(2);
    expect(optimizeEnclosedLayout({ ...G1, batteryCount: 1, batteryUnits: DECL }).candidates).toHaveLength(1);
  });

  it("7. drops the slot an obstacle hits and renumbers the next one rack-2", () => {
    const room = { ...R8, obstacles: [{ x: 0.75, y: 0.15, width: 0.5, depth: 0.5 }] };
    const best = optimizeEnclosedLayout({ ...G1, room, batteryUnits: DECL }).bestCandidate;
    expect(best?.positions.some((p) => close(p.x, 0.7) && p.rowIndex === 0)).toBe(false);
    expect(best?.positions.find((p) => close(p.x, 1.3) && p.rowIndex === 0)?.rackId).toBe("rack-2");
  });

  it("8. optimizeLayout dispatches a declared body to the enclosed placer", () => {
    expect(optimizeLayout({ ...G1, batteryUnits: DECL })).toEqual(optimizeEnclosedLayout({ ...G1, batteryUnits: DECL }));
  });
});
