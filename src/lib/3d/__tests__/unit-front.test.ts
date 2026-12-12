// EBATT-767 (OD-3): the one rotation → front function, its typed error, and the callers that now route through it.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { footprintTurned, ROTATION_TOLERANCE_RAD, unitFront, UnsupportedRotationError } from "../unit-front";
import { enclosedUnitsOf, footprintOf, wallUnitOf } from "../placement-overrides";
import type { SceneData } from "../spatial-bridge";

type Unit = SceneData["cabinets"][number];

const G = JSON.parse(
  readFileSync(fileURLToPath(new URL("./fixtures/scene-goldens.json", import.meta.url)), "utf8"),
) as Record<string, { scene: SceneData }>;
/** A real bridged scene, deep-copied so a case cannot leak into another. */
const golden = (name: string): SceneData => structuredClone(G[name].scene);
const DONOR_GOLDEN = "cabinet-charger-envelope";

/** The caught error, for field inspection; fails the case if nothing was thrown. */
function caught(fn: () => unknown): UnsupportedRotationError {
  try {
    fn();
  } catch (err: unknown) {
    if (err instanceof UnsupportedRotationError) return err;
    throw err;
  }
  throw new Error("expected UnsupportedRotationError, nothing was thrown");
}

describe("unitFront (EBATT-767, OD-3)", () => {
  const PLUS_Y = [0, 2 * Math.PI, -2 * Math.PI, 4 * Math.PI, 1e-7, -1e-7, 2 * Math.PI - 1e-7];
  it.each(PLUS_Y)("should return +y at rotation %s (case 1)", (rotation) => {
    expect(unitFront({ rackId: "rack-1", rotation })).toBe("+y");
  });

  const PLUS_X = [Math.PI / 2, Math.PI / 2 + 2 * Math.PI, (-3 * Math.PI) / 2, Math.PI / 2 + 9e-7];
  it.each(PLUS_X)("should return +x at rotation %s (case 2)", (rotation) => {
    expect(unitFront({ rackId: "rack-1", rotation })).toBe("+x");
  });

  const REFUSED = [
    Math.PI, (3 * Math.PI) / 2, -Math.PI / 2, Math.PI / 4, 1e-5, Math.PI / 2 + 2e-6, Number.NaN, Number.POSITIVE_INFINITY,
  ];
  it.each(REFUSED)("should throw UnsupportedRotationError naming the unit at rotation %s (case 3)", (rotation) => {
    expect(() => unitFront({ rackId: "rack-7", rotation })).toThrow(UnsupportedRotationError);
    const err = caught(() => unitFront({ rackId: "rack-7", rotation }));
    expect(err.name).toBe("UnsupportedRotationError");
    expect(err.rackId).toBe("rack-7");
    expect(Object.is(err.rotation, rotation)).toBe(true);
    expect(err.message).toContain("rack-7");
  });

  it("should give the exact user-facing message for a half turn (case 3)", () => {
    const err = caught(() => unitFront({ rackId: "rack-2", rotation: Math.PI }));
    expect(err.message).toBe(
      "Unit rack-2 is turned 180°. Drawings support units turned 0° or 90° only; no drawing was made.",
    );
  });

  it("should accept within the tolerance and refuse just beyond it", () => {
    expect(unitFront({ rackId: "r", rotation: 0.9 * ROTATION_TOLERANCE_RAD })).toBe("+y");
    expect(() => unitFront({ rackId: "r", rotation: 2 * ROTATION_TOLERANCE_RAD })).toThrow(UnsupportedRotationError);
  });
});

describe("footprintTurned and footprintOf (case 4)", () => {
  it.each([
    [0, false],
    [Math.PI, false],
    [Math.PI / 2, true],
    [(3 * Math.PI) / 2, true],
  ])("should report footprintTurned(%s) as %s", (rotation, turned) => {
    expect(footprintTurned(rotation)).toBe(turned);
  });

  it("should keep a half-turned unit's footprint unswapped and not throw", () => {
    const donor = golden(DONOR_GOLDEN).cabinets[0];
    const { width, depth } = donor.data.cabinet;
    expect(width).not.toBe(depth); // precondition: a swap would be visible
    expect(footprintOf({ ...donor, rotation: Math.PI })).toEqual({ width, depth });
  });
});

describe("wallUnitOf / enclosedUnitsOf route through unitFront (case 5)", () => {
  const withUnit = (unit: Unit): SceneData => ({ ...golden(DONOR_GOLDEN), cabinets: [unit] });
  /** A wall-mounted equipment unit: the only fields wallUnitOf reads are kind, elevation.wallMounted and rotation. */
  const wallUnit = (rotation: number): Unit => ({
    ...golden(DONOR_GOLDEN).cabinets[0], rackId: "rack-w", rotation,
    kind: "equipmentRack", elevation: { wallMounted: true },
  }) as unknown as Unit;
  const enclosedUnit = (rotation: number): Unit => ({
    ...golden(DONOR_GOLDEN).cabinets[0], rackId: "rack-e", rotation, enclosed: true,
  });

  it("should give north at 0 and east at a quarter turn", () => {
    expect(wallUnitOf(withUnit(wallUnit(0)))).toEqual({ index: 0, front: "north" });
    expect(wallUnitOf(withUnit(wallUnit(Math.PI / 2)))).toEqual({ index: 0, front: "east" });
    expect(enclosedUnitsOf(withUnit(enclosedUnit(0)))).toEqual([{ index: 0, front: "north" }]);
    expect(enclosedUnitsOf(withUnit(enclosedUnit(Math.PI / 2)))).toEqual([{ index: 0, front: "east" }]);
  });

  it("should throw naming the wall-mounted unit at a half turn", () => {
    expect(caught(() => wallUnitOf(withUnit(wallUnit(Math.PI)))).rackId).toBe("rack-w");
  });

  it("should throw naming the flagged unit at a half turn", () => {
    expect(caught(() => enclosedUnitsOf(withUnit(enclosedUnit(Math.PI)))).rackId).toBe("rack-e");
  });
});

describe("every committed scene golden has a supported rotation (case 6)", () => {
  it("should accept every unit of every golden, and check at least one", () => {
    let checked = 0;
    for (const id of Object.keys(G)) {
      for (const c of G[id].scene.cabinets) {
        expect(() => unitFront(c)).not.toThrow();
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
