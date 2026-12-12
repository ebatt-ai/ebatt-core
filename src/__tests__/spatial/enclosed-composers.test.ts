/**
 * EBATT-629 (ENCLCLEAR) S4 — the composers under the enclosed rule (enclosure-layout.ts, wall-mount-layout.ts). Values
 * are hand-derived (plan Phase 4.4): 48 V row pitch 0.6 + 0.914 = 1.514, a-grid 0.1 + i·0.6. A mismatch is a defect or
 * a table error: never re-pin to the output. Test 9 = obstacle-placement.test.ts + enclosed-placement.test.ts, unchanged.
 */
import { describe, expect, it } from "vitest";
import { frontClearDepthM } from "@/lib/spatial/enclosed-rules";
import { optimizeEnclosureLayout } from "@/lib/spatial/enclosure-layout";
import { equipmentKeepOut } from "@/lib/spatial/keep-out";
import { slotHitsObstacle } from "@/lib/spatial/obstacle-placement";
import { optimizationInputSchema, type BatteryPlacement } from "@/lib/spatial/schemas";
import { isTurned, optimizeWallMountLayout } from "@/lib/spatial/wall-mount-layout";
import { validateWithWallUnit, type WallUnit, type WallUnitFront } from "@/lib/spatial/wall-mount-rules";
import type { LayoutCandidate, LayoutOptimizationResult } from "@/lib/spatial/types";

const R8 = { length: 8, width: 6, height: 3 };
const BAL = { spaceUtilization: 0.4, accessibility: 0.3, compliance: 0.3 }; // sector-presets.ts "balanced"
const C600 = { width: 0.6, depth: 0.6, height: 1.2 }; // EBATT-624 CUSTOM_600
const DECL = { kind: "enclosed" } as const;
const WALL = { batteryWidth: 0.6, batteryDepth: 0.45, batteryHeight: 0.7, systemVoltage: 48, weights: BAL };
const CAB = { batteryWidth: 0.6, batteryDepth: 0.5, batteryHeight: 1.2, batteryCount: 1, systemVoltage: 48 };
const G2 = { room: R8, ...WALL, batteryCount: 3, firstUnit: { mount: "wall" } };
const G3 = { room: R8, ...CAB, weights: BAL, enclosures: { footprint: C600, count: 3 } };
const G4 = { room: R8, ...WALL, batteryCount: 1, firstUnit: { mount: "wall" }, enclosures: { footprint: C600, count: 3 } };
const PITCH = 0.6 + 0.914;

/** The route's dispatch (route.ts) for the two composer bodies. */
const run = (body: object): LayoutOptimizationResult => {
  const b = optimizationInputSchema.parse(body);
  return b.enclosures ? optimizeEnclosureLayout({ ...b, enclosures: b.enclosures }) : optimizeWallMountLayout(b);
};
const close = (a: number, b: number): boolean => Math.abs(a - b) <= 0.001;
const onGrid = (v: number, step: number): boolean => close(v, 0.1 + Math.round((v - 0.1) / step) * step);
const placementsOf = (c: LayoutCandidate): BatteryPlacement[] => c.positions.map((p, i) => ({ x: p.x, y: p.y,
  ...(i > 0 && c.enclosureFootprint ? c.enclosureFootprint : { width: c.effectiveRackWidth, depth: c.effectiveRackDepth }),
  height: 1, label: p.rackId }));
/** Mean enclosure-centre distance to rack-1's centre. */
const meanDist = (c: LayoutCandidate): number => {
  const [k, ...rest] = placementsOf(c);
  return rest.reduce((s, q) => s + Math.hypot(q.x + q.width / 2 - k.x - k.width / 2, q.y + q.depth / 2 - k.y - k.depth / 2),
    0) / rest.length;
};
/** Units 1..n: rears on the outward grid, abutting along the wall, clear front, no open-rack violation. */
const expectEnclosed = (c: LayoutCandidate, front: WallUnitFront, wallFront: WallUnitFront | null): void => {
  const placements = placementsOf(c);
  const keepOut = equipmentKeepOut(placements[0], R8, 48, wallFront);
  placements.slice(1).forEach((q, j) => {
    const [o, a] = front === "north" ? [q.y, q.x] : [q.x, q.y];
    expect(onGrid(o, PITCH) && onGrid(a, 0.6)).toBe(true);
    expect(slotHitsObstacle(q, q.width, q.depth, keepOut)).toBe(false);
    expect(frontClearDepthM(R8, placements, j + 1, front)).toBeGreaterThanOrEqual(0.914 - 0.001);
  });
  expect(c.violations.filter((v) => v.placementIndex >= 1 && v.type !== "working_space")).toEqual([]);
};
const rack1Violations = (c: LayoutCandidate, wall: WallUnit | null): unknown[] =>
  validateWithWallUnit({ room: { ...R8, doors: [], obstacles: [] }, placements: placementsOf(c), systemVoltage: 48 },
    wall).filter((v) => v.placementIndex === 0);

describe("EBATT-629 S4: enclosure composer (declared enclosures)", () => {
  const g3 = run(G3);
  const decl = run({ ...G3, batteryUnits: DECL });

  it("1. keeps the cabinet at its undeclared solo best on every candidate (D1, rule 3)", () => {
    expect(decl.candidates.length).toBeGreaterThan(0);
    for (const c of decl.candidates) expect(c.positions[0]).toEqual(g3.bestCandidate?.positions[0]);
  });

  it("2. stands every enclosure back-to-wall on the abutting grid, clear of the keep-out, in the cabinet's turn", () => {
    for (const c of decl.candidates) { expectEnclosed(c, "north", null); expect(c.enclosureFootprint).toEqual(C600); }
  });

  it("3. gives enclosures no maintenance or aisle violation; rack-1 keeps today's rule", () => {
    for (const c of decl.candidates) {
      const types = c.violations.filter((v) => v.placementIndex >= 1).map((v) => v.type);
      expect(types.filter((t) => t === "maintenance_access" || t === "aisle_width")).toEqual([]);
      expect(c.violations.filter((v) => v.placementIndex === 0)).toEqual(rack1Violations(c, null));
    }
  });

  it("4. places the enclosures nearer the cabinet and adds wallAdjacency and proximity to the scores", () => {
    const [best, undecl] = [decl.bestCandidate, g3.bestCandidate] as LayoutCandidate[];
    expect(meanDist(best)).toBeLessThan(meanDist(undecl));
    expect(meanDist(best)).toBeCloseTo(2.322, 3);
    expect(best.scores.wallAdjacency).toBe(1);
    expect(best.scores.proximity).toBe(0.768);
    expect(undecl.scores).not.toHaveProperty("wallAdjacency");
    expect(undecl.scores).not.toHaveProperty("proximity");
  });

  it("5. faces a turned cabinet's enclosures east, rears on x = 0.1 + r·1.514", () => {
    // In 8 × 6 the 0.5 × 0.6 cabinet stays unturned; a 2 m wide room turns it. Its keep-out then spans the room's
    // width, so rows 0–1 are dropped and the rears stand at x = 0.1 + 2·1.514.
    const best = run({ ...G3, room: { ...R8, width: 2 }, batteryWidth: 0.5, batteryDepth: 0.6, batteryUnits: DECL })
      .bestCandidate as LayoutCandidate;
    expect(isTurned(best, 0.5)).toBe(true);
    const keepOut = equipmentKeepOut(placementsOf(best)[0], { ...R8, width: 2 }, 48, null);
    best.positions.slice(1).forEach((p) => {
      expect(close(p.x, 0.1 + 2 * PITCH) && onGrid(p.y, 0.6)).toBe(true);
      expect(slotHitsObstacle(p, 0.6, 0.6, keepOut)).toBe(false);
    });
    expect(best.violations.filter((v) => v.placementIndex >= 1)).toEqual([]);
    expect(best.violations.filter((v) => v.placementIndex === 0).map((v) => v.type)).toEqual(["maintenance_access"]);
    // A turned wall cabinet (rear on x = 0) leaves row 0 free: the nearest enclosure's rear is at x = 0.1.
    const w = run({ ...G4, room: { ...R8, width: 1.5 }, batteryWidth: 0.5, batteryDepth: 0.6, batteryUnits: DECL })
      .bestCandidate as LayoutCandidate; // rear-flush at (0, 0.9), front east
    expect(isTurned(w, 0.5)).toBe(true);
    expect(w.positions.slice(1).map((p) => [p.x, p.y])).toEqual([[0.1, 0.1], [1.614, 0.7], [1.614, 0.1]]);
    expect(w.isValid).toBe(true);
  });

  it("6. G4: keeps the wall cabinet and its wall rule; the enclosures follow test 2", () => {
    const undecl = run(G4).bestCandidate as LayoutCandidate;
    const g4 = run({ ...G4, batteryUnits: DECL });
    expect(g4.candidates.length).toBeGreaterThan(0);
    for (const c of g4.candidates) {
      expect(c.positions[0]).toEqual(undecl.positions[0]);
      expect(c.violations.filter((v) => v.placementIndex === 0)).toEqual(rack1Violations(c, { index: 0, front: "north" }));
      expectEnclosed(c, "north", "north");
    }
    expect(g4.bestCandidate?.positions.slice(1).map((p) => [p.x, p.y])).toEqual([[6.1, 0.1], [5.5, 0.1], [4.9, 0.1]]);
  });

  it("8. fills nearest the cabinet: the keep-out drops row-0 slots 0–3, the best takes slots 4, 5 and 6", () => {
    expect(decl.bestCandidate?.positions.slice(1).map((p) => [p.x, p.y, p.rowIndex]))
      .toEqual([[2.5, 0.1, 1], [3.1, 0.1, 1], [3.7, 0.1, 1]]);
  });
});

describe("EBATT-629 S4: wall-mount composer (declared firstUnit)", () => {
  it("7. G2: keeps the rear-flush wall cabinet; overflow units stand at the rear gap with no open-rack violation", () => {
    const g2 = run({ ...G2, batteryUnits: DECL });
    const best = g2.bestCandidate as LayoutCandidate;
    expect(best.positions[0]).toEqual(run(G2).bestCandidate?.positions[0]);
    expect(best.positions[0]).toMatchObject({ x: 7.3, y: 0 });
    expect(best.positions.slice(1).map((p) => [p.x, p.y])).toEqual([[0.1, 0.1], [0.7, 0.1]]);
    for (const c of g2.candidates) {
      const types = c.violations.filter((v) => v.placementIndex >= 1).map((v) => v.type);
      expect(types.filter((t) => t === "maintenance_access" || t === "side_clearance")).toEqual([]);
      expect(c.scores.wallAdjacency).toBe(1);
      expect(c.scores).not.toHaveProperty("proximity");
    }
  });
});
