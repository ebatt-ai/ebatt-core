/**
 * Tests for the enclosed front-access cabinet clearance rule (EBATT-629 Sprint 2).
 */
import { describe, it, expect } from "vitest";
import {
  frontBand,
  frontClearDepthM,
  validateWithEnclosedUnits,
  type EnclosedUnit,
} from "@/lib/spatial/enclosed-rules";
import { validateWithWallUnit, wallUnitViolations } from "@/lib/spatial/wall-mount-rules";
import { validateClearances, type ClearanceViolation } from "@/lib/spatial/clearance-validator";
import { clearanceValidationSchema, type BatteryPlacement, type ClearanceValidationInput } from "@/lib/spatial/schemas";

/** 8m x 6m x 3m room. */
const R8 = { length: 8, width: 6, height: 3, doors: [], obstacles: [] };

/** A w x d floor unit (default 0.6m x 0.6m). */
const unitAt = (x: number, y: number, w = 0.6, d = 0.6): BatteryPlacement => ({ x, y, width: w, depth: d, height: 1.2 });
/** The same unit in the "east" frame: x and y, width and depth swapped. */
const eastAt = (x: number, y: number, w = 0.6, d = 0.6): BatteryPlacement => unitAt(y, x, d, w);
const makeInput = (placements: BatteryPlacement[], voltage = 48, room = R8): ClearanceValidationInput =>
  ({ room, placements, systemVoltage: voltage });
const allNorth = (n: number): EnclosedUnit[] => Array.from({ length: n }, (_, index) => ({ index, front: "north" }));
const row = (y: number): BatteryPlacement[] => [unitAt(0.1, y), unitAt(0.7, y), unitAt(1.3, y)];
const of = (vs: ClearanceViolation[], i: number): ClearanceViolation[] => vs.filter((v) => v.placementIndex === i);

const twoRowsClose = validateWithEnclosedUnits(makeInput([...row(0.1), ...row(1.5)]), null, allNorth(6));
// 1.0 m of clear front depth at 480 V: above the IEEE 484 / 0-150 V 0.914 m band, below the
// 151-600 V Condition-3 cell of 1.219 m — so this fixture discriminates the NEC depth instead of
// passing both. (At 125 V it would pass at 0.914 m, which is why the fixture uses 480 V.)
const at480 = validateWithEnclosedUnits(makeInput([unitAt(0.1, 0.1)], 480, { ...R8, width: 1.7 }), null, allNorth(1));
const narrow = validateWithEnclosedUnits(
  makeInput([unitAt(0.05, 0.1)], 48, { ...R8, length: 0.7 }), null, allNorth(1));

/** V2a's literal input (obstacle-placement.test.ts), copied rather than imported. */
const W = (x: number, y: number): object => ({ x, y, width: 0.6, depth: 0.45, height: 0.7 });
const V2 = clearanceValidationSchema.parse({
  room: { length: 5, width: 4, height: 3 }, systemVoltage: 48, placements: [W(4.3, 0), W(0.914, 0.914), W(3.6, 0.2)],
});

/** Rack 1 a wall cabinet (4.3, 0) facing north, racks 2-3 enclosed units, in a 5m x 4m room. */
const room = { length: 5, width: 4, height: 3, doors: [], obstacles: [] };
const placements = [{ x: 4.3, y: 0, width: 0.6, depth: 0.45, height: 0.65 }, unitAt(0.1, 0.1), unitAt(0.7, 0.1)];
const wall = { index: 0, front: "north" } as const;

describe("enclosed-rules", () => {
  it("should replace the open-rack access checks of a back-to-wall row with the front working space", () => {
    const input = makeInput(row(0.1));
    expect(validateClearances(input).violations.some((v) => v.type === "maintenance_access")).toBe(true);
    expect(validateWithEnclosedUnits(input, null, allNorth(3))).toEqual([]);
  });

  it("should accept two rows 914mm apart and flag the front row when the gap is 800mm", () => {
    expect(validateWithEnclosedUnits(makeInput([...row(0.1), ...row(1.614)]), null, allNorth(6))).toEqual([]);
    for (const i of [0, 1, 2]) {
      expect(of(twoRowsClose, i).some((v) => v.type === "working_space" && v.standard === "IEEE-484"
        && v.actualClearance === 0.8 && v.direction === "north")).toBe(true);
    }
    expect(twoRowsClose.some((v) => v.type === "aisle_width" || v.type === "maintenance_access")).toBe(false);
    for (const i of [3, 4, 5]) expect(of(twoRowsClose, i)).toEqual([]);
  });

  it("should accept an exactly 914mm front space whose float difference lands just below 0.914", () => {
    const shallow = (y: number): BatteryPlacement[] => [0.1, 0.7, 1.3].map((x) => unitAt(x, y, 0.6, 0.45));
    expect(1.464 - (0.1 + 0.45)).toBeLessThan(0.914);
    expect(validateWithEnclosedUnits(makeInput([...shallow(0.1), ...shallow(1.464)]), null, allNorth(6))).toEqual([]);
  });

  it("should apply the NEC 480 Condition-3 depth to the front depth", () => {
    expect(at480.map((v) => [v.type, v.standard, v.requiredClearance, v.actualClearance])).toEqual([
      ["working_space", "NEC-480", 1.219, 1.0],
    ]);
  });

  it("should flag a front working space narrower than 762mm (NEC 110.26(A)(2))", () => {
    expect(narrow.map((v) => [v.type, v.standard, v.requiredClearance, v.actualClearance])).toEqual([
      ["working_space", "NEC-480", 0.762, 0.7],
    ]);
    expect(narrow[0].suggestion).toContain("110.26(A)(2)");
  });

  it("should centre the front band on the unit and keep it inside the room", () => {
    const band = (p: BatteryPlacement): number[] => Object.values(frontBand(R8, p, "north"));
    const cases: [BatteryPlacement, number[]][] = [
      [unitAt(0.1, 0.1), [0.019, 0.781]], [unitAt(0, 0.1), [0, 0.762]],
      [unitAt(1, 0.1, 0.9), [1, 1.9]], [unitAt(7.4, 0.1), [7.238, 8]],
    ];
    for (const [p, [a0, a1]] of cases) {
      const [b0, b1] = band(p);
      expect(b0).toBeCloseTo(a0, 6);
      expect(b1).toBeCloseTo(a1, 6);
    }
  });

  it.each([
    ["north", unitAt, R8],
    ["east", eastAt, { ...R8, length: 6, width: 8 }],
  ] as const)("should measure the clear front depth across the band (%s)", (front, at, room) => {
    expect(frontClearDepthM(room, [at(0.1, 0.1), at(0.7, 0.1, 0.6, 0.9)], 0, front)).toBeCloseTo(0, 6);
    expect(frontClearDepthM(room, [at(0.1, 0.1), at(0.7, 0.1)], 0, front)).toBeCloseTo(5.3, 6);
    expect(frontClearDepthM(room, [at(0.1, 1.614), at(0.1, 0.1)], 0, front)).toBeCloseTo(3.786, 6);
  });

  it("should compose with the wall rule and keep the wall unit's own violations", () => {
    const out = validateWithEnclosedUnits(makeInput(placements, 48, room), wall, allNorth(3).slice(1));
    expect(of(out, 0)).toEqual(wallUnitViolations(room, placements, 48, wall));
    const banned = new Set(["maintenance_access", "aisle_width", "side_clearance"]);
    expect([...of(out, 1), ...of(out, 2)].some((v) => banned.has(v.type))).toBe(false);
  });

  it("should return validateWithWallUnit's array unchanged when no unit is enclosed", () => {
    expect(validateWithEnclosedUnits(V2, { index: 0, front: "north" }, [])).toEqual(
      validateWithWallUnit(V2, { index: 0, front: "north" }));
  });

  it("should never treat the wall unit as enclosed", () => {
    expect(of(validateWithEnclosedUnits(V2, wall, allNorth(3)), 0)).toEqual(of(validateWithWallUnit(V2, wall), 0));
    // A 1.2m-wide room gives the wall unit its own front violations, so the comparison is not [] vs [].
    const tight = { ...room, width: 1.2 };
    const own = wallUnitViolations(tight, placements, 48, wall);
    expect(own.length).toBeGreaterThan(0);
    expect(of(validateWithEnclosedUnits(makeInput(placements, 48, tight), wall, allNorth(3)), 0)).toEqual(own);
  });

  it("should name the front working space and never maintenance access (rule 5)", () => {
    const all = [...twoRowsClose, ...at480, ...narrow];
    expect(all.length).toBeGreaterThan(0);
    for (const v of all) {
      expect(v.suggestion).toContain("front working space");
      expect(`${v.suggestion} ${v.placementLabel}`).not.toMatch(/maintenance/i);
    }
  });

  describe("NEC Condition (EBATT-811 Sprint 2)", () => {
    const depthRow = (condition?: 1 | 2 | 3) => {
      const body = makeInput([unitAt(0.1, 0.1)], 480, { ...R8, width: 1.7 });
      const conditioned: ClearanceValidationInput = condition === undefined ? body : { ...body, condition };
      return validateWithEnclosedUnits(conditioned, null, allNorth(1));
    };

    it("should honour the requested Condition on the front depth", () => {
      expect(depthRow(1)).toEqual([]);
      const at2 = depthRow(2);
      expect(at2.map((v) => [v.type, v.standard, v.requiredClearance, v.actualClearance])).toEqual([
        ["working_space", "NEC-480", 1.067, 1.0],
      ]);
      expect(at2[0].suggestion).toContain("at Condition 2 per NEC Table 110.26(A)(1)");
    });

    it("should leave the NEC 110.26(A)(2) width suggestion unconditioned", () => {
      expect(narrow).toHaveLength(1);
      expect(narrow[0].suggestion).toContain("110.26(A)(2)");
      expect(narrow[0].suggestion).not.toContain("at Condition");
    });

    it("should default to Condition 3 when the body omits it", () => {
      const implicit = depthRow(undefined);
      expect(implicit.map((v) => v.requiredClearance)).toEqual([1.219]);
      expect(implicit).toEqual(depthRow(3));
    });
  });
});
