/**
 * EBATT-623 Sprint 3 (D1, D2, DP2): optimizeEnclosureLayout fixes the equipment cabinet at its solo best and
 * places the enclosures around its keep-out zone, renumbered and validated as one mixed-footprint set.
 */
import { describe, expect, it } from "vitest";
import { optimizeEnclosureLayout, type EnclosureLayoutInput } from "@/lib/spatial/enclosure-layout";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { isTurned, optimizeWallMountLayout } from "@/lib/spatial/wall-mount-layout";
import { equipmentKeepOut } from "@/lib/spatial/keep-out";
import { slotHitsObstacle, type ObstacleRect } from "@/lib/spatial/obstacle-placement";
import type { WallUnitFront } from "@/lib/spatial/wall-mount-rules";
import type { LayoutCandidate } from "@/lib/spatial/types";

const FLOOR = {
  room: { length: 8, width: 6, height: 3 },
  batteryWidth: 0.6, batteryDepth: 0.5, batteryHeight: 1.3, batteryCount: 1, systemVoltage: 48,
};
const ENCL = { footprint: { width: 0.8, depth: 0.6, height: 2.0 }, count: 3 };

/** The keep-out zone recomputed from the candidate's own cabinet (rack-1). */
function zoneOf(c: LayoutCandidate, input: EnclosureLayoutInput, wallFront: WallUnitFront | null): ObstacleRect {
  const cab = c.positions[0];
  return equipmentKeepOut({ x: cab.x, y: cab.y, width: c.effectiveRackWidth, depth: c.effectiveRackDepth,
    height: input.batteryHeight }, input.room, input.systemVoltage, wallFront);
}

/** Does any enclosure (rackIndex ≥ 1) of `c` hit `zone` at the candidate's enclosure footprint? */
function hitsZone(c: LayoutCandidate, zone: ObstacleRect): boolean {
  const f = c.enclosureFootprint!;
  return c.positions.slice(1).some((p) => slotHitsObstacle(p, f.width, f.depth, zone));
}

describe("optimizeEnclosureLayout (EBATT-623 S3)", () => {
  it("should fix the cabinet at its solo best and number the enclosures rack-2.. (D1 + D2, floor)", () => {
    const result = optimizeEnclosureLayout({ ...FLOOR, enclosures: ENCL });
    const soloCabinet = optimizeLayout({ ...FLOOR }).bestCandidate!.positions[0];
    expect(result.candidates.length).toBeGreaterThan(0);
    expect(soloCabinet.x).toBeCloseTo(0.914, 6);
    expect(soloCabinet.y).toBeCloseTo(0.914, 6);
    for (const c of result.candidates) {
      expect(c.positions[0]).toEqual(soloCabinet);
      c.positions.forEach((p, i) => {
        expect(p.rackId).toBe(`rack-${i + 1}`);
        expect(p.rackIndex).toBe(i);
      });
      expect(c.requestedCount).toBe(4);
      expect([c.effectiveRackWidth, c.effectiveRackDepth]).toEqual([0.6, 0.5]);
      expect(c.enclosureFootprint).toEqual({ width: 0.8, depth: 0.6, height: 2.0 }); // single orientation
      expect(c.floorLoadingKgM2).toBeNull();
    }
    expect(result.bestCandidate!.rackCount).toBe(4);
  });

  it("should keep every floor-cabinet enclosure out of the keep-out zone (D3)", () => {
    const input: EnclosureLayoutInput = { ...FLOOR, enclosures: ENCL };
    const result = optimizeEnclosureLayout(input);
    expect(result.candidates.length).toBeGreaterThan(0);
    for (const c of result.candidates) expect(hitsZone(c, zoneOf(c, input, null))).toBe(false);
  });

  it("should hang a wall cabinet rear-flush and keep the enclosures out of its front zone", () => {
    const input: EnclosureLayoutInput = { ...FLOOR, batteryDepth: 0.45, firstUnit: { mount: "wall" }, enclosures: ENCL };
    const result = optimizeEnclosureLayout(input);
    const solo = optimizeWallMountLayout({ ...input, batteryCount: 1 }).bestCandidate!;
    expect(isTurned(solo, input.batteryWidth)).toBe(false);
    expect(result.candidates.length).toBeGreaterThan(0);
    for (const c of result.candidates) {
      expect(c.positions[0]).toEqual(solo.positions[0]);
      expect(c.positions[0].y).toBeLessThanOrEqual(0.001);
      expect(hitsZone(c, zoneOf(c, input, "north"))).toBe(false);
    }
  });

  it("should turn the enclosures with a turned cabinet and drop cross-oriented candidates (DP2)", () => {
    // F3-2: the spec's 8 × 2.8 room gave the engine no turned candidate; 7 × 2.8 holds both preconditions.
    const input: EnclosureLayoutInput = {
      room: { length: 7, width: 2.8, height: 3 }, batteryWidth: 0.6, batteryDepth: 1.2, batteryHeight: 2.0,
      batteryCount: 1, systemVoltage: 48, enclosures: { footprint: { width: 0.6, depth: 0.8, height: 1.8 }, count: 2 },
    };
    const soloBest = optimizeLayout({ ...input, batteryCount: 1 }).bestCandidate!;
    expect(isTurned(soloBest, 0.6)).toBe(true); // precondition 1
    const cab = soloBest.positions[0];
    const keepOut = equipmentKeepOut({ x: cab.x, y: cab.y, width: soloBest.effectiveRackWidth,
      depth: soloBest.effectiveRackDepth, height: input.batteryHeight }, input.room, input.systemVoltage, null);
    const engine = optimizeLayout({
      room: { ...input.room, obstacles: [keepOut] }, batteryWidth: 0.8, batteryDepth: 0.6, batteryHeight: 1.8,
      batteryCount: 2, systemVoltage: input.systemVoltage,
    });
    expect(engine.candidates.some((c) => isTurned(c, 0.8))).toBe(true); // precondition 2

    const result = optimizeEnclosureLayout(input);
    expect(result.candidates.length).toBe(engine.candidates.filter((c) => !isTurned(c, 0.8)).length);
    expect(result.candidates.length).toBeGreaterThan(0);
    for (const c of result.candidates) {
      expect(c.enclosureFootprint).toEqual({ width: 0.8, depth: 0.6, height: 1.8 });
      expect(hitsZone(c, keepOut)).toBe(false);
    }
  });

  it("should label every violation with the renumbered rackId (D2)", () => {
    const result = optimizeEnclosureLayout({
      ...FLOOR, room: { length: 8, width: 1.6, height: 3 }, enclosures: { ...ENCL, count: 2 },
    });
    const all = result.candidates.flatMap((c) => c.violations);
    expect(all.some((v) => v.placementIndex >= 1)).toBe(true); // precondition
    for (const c of result.candidates) {
      for (const v of c.violations) expect(v.placementLabel).toBe(c.positions[v.placementIndex].rackId);
    }
  });

  it("should still honour user obstacles alongside the keep-out", () => {
    const obstacle = { x: 3.734, y: 0.914, width: 0.3, depth: 0.3 };
    const input: EnclosureLayoutInput = { ...FLOOR, room: { ...FLOOR.room, obstacles: [obstacle] }, enclosures: ENCL };
    const result = optimizeEnclosureLayout(input);
    expect(result.candidates.length).toBeGreaterThan(0);
    for (const c of result.candidates) {
      expect(hitsZone(c, obstacle)).toBe(false);
      expect(hitsZone(c, zoneOf(c, input, null))).toBe(false);
    }
  });

  it("should return no candidates and the solo room analysis when no cabinet fits", () => {
    const room = { length: 0.5, width: 0.5, height: 3 };
    const result = optimizeEnclosureLayout({ ...FLOOR, room, enclosures: ENCL });
    expect(result.candidates).toEqual([]);
    expect(result.bestCandidate).toBeNull();
    expect(result.roomAnalysis).toEqual(optimizeLayout({ ...FLOOR, room }).roomAnalysis);
  });
});
