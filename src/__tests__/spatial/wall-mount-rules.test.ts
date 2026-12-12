/**
 * Tests for the wall-mounted equipment cabinet clearance rules (EBATT-614 Sprint 1).
 */
import { describe, it, expect } from "vitest";
import {
  WALL_CABINET_SIDE_CLEARANCE_M,
  intrudesWallUnitZone,
  validateWithWallUnit,
  wallUnitViolations,
  wallUnitWorkingSpaceM,
} from "@/lib/spatial/wall-mount-rules";
import { validateClearances } from "@/lib/spatial/clearance-validator";
import type { BatteryPlacement, ClearanceValidationInput } from "@/lib/spatial/schemas";

/** 5m x 4m x 3m room, as the Design Studio equipment defaults. */
const ROOM = { length: 5, width: 4, height: 3, doors: [], obstacles: [] };
const VOLTAGE = 48;

/** wall-12u-600 footprint, rear on y = 0 (front "north"). */
const cabinetAt = (x: number, y = 0): BatteryPlacement => ({ x, y, width: 0.6, depth: 0.45, height: 0.65 });
/** A 0.6m x 0.6m floor unit. */
const floorAt = (x: number, y: number): BatteryPlacement => ({ x, y, width: 0.6, depth: 0.6, height: 1.2 });

function makeInput(placements: BatteryPlacement[], voltage = VOLTAGE): ClearanceValidationInput {
  return { room: ROOM, placements, systemVoltage: voltage };
}

describe("wall-mount-rules", () => {
  it("should expose the judgement side clearance and the voltage-band working space", () => {
    expect(WALL_CABINET_SIDE_CLEARANCE_M).toBe(0.1);
    expect(wallUnitWorkingSpaceM(48)).toBe(0.914);
    expect(wallUnitWorkingSpaceM(400)).toBe(1.219);
    expect(wallUnitWorkingSpaceM(800)).toBe(1.524);
  });

  it("should report no violations for a cabinet rear-flush on the wall, 0.1m from the east wall", () => {
    expect(wallUnitViolations(ROOM, [cabinetAt(4.3)], VOLTAGE, { index: 0, front: "north" })).toEqual([]);
  });

  it("should replace the battery maintenance-access flags of the wall unit", () => {
    const input = makeInput([cabinetAt(4.3)]);
    const battery = validateClearances(input).violations;
    expect(battery.some((v) => v.placementIndex === 0 && v.type === "maintenance_access")).toBe(true);
    const wall = validateWithWallUnit(input, { index: 0, front: "north" });
    expect(wall.filter((v) => v.placementIndex === 0)).toEqual([]);
  });

  it("should flag front working space against IEEE 484 and the NEC 480 voltage band", () => {
    const narrow = { ...ROOM, width: 1.2 };
    const at48 = wallUnitViolations(narrow, [cabinetAt(4.3)], 48, { index: 0, front: "north" });
    expect(at48.map((v) => [v.type, v.standard, v.requiredClearance, v.direction, v.actualClearance])).toEqual([
      ["working_space", "IEEE-484", 0.914, "north", 0.75],
      ["working_space", "NEC-480", 0.914, "north", 0.75],
    ]);
    const at400 = wallUnitViolations(narrow, [cabinetAt(4.3)], 400, { index: 0, front: "north" });
    expect(at400.find((v) => v.standard === "NEC-480")?.requiredClearance).toBe(1.219);
  });

  describe("side clearance", () => {
    const sideOf = (placements: BatteryPlacement[]): unknown[] =>
      wallUnitViolations(ROOM, placements, VOLTAGE, { index: 0, front: "north" })
        .map((v) => [v.type, v.standard, v.direction, v.requiredClearance, v.actualClearance]);

    it("should flag a cabinet 50mm from the west wall", () => {
      expect(sideOf([cabinetAt(0.05)])).toEqual([["side_clearance", "design-judgement", "west", 0.1, 0.05]]);
    });

    it("should flag a cabinet 50mm from the east wall", () => {
      expect(sideOf([cabinetAt(5 - 0.6 - 0.05)])).toEqual([["side_clearance", "design-judgement", "east", 0.1, 0.05]]);
    });

    it("should flag a floor unit 50mm beside the cabinet", () => {
      expect(sideOf([cabinetAt(4.3), floorAt(3.65, 0.2)]))
        .toEqual([["side_clearance", "design-judgement", "between_racks", 0.1, 0.05]]);
    });
  });

  it("should measure an east-facing cabinet along the x = 0 wall", () => {
    const east = { index: 0, front: "east" } as const;
    const cab = (y: number): BatteryPlacement => ({ x: 0, y, width: 0.45, depth: 0.6, height: 0.65 });
    expect(wallUnitViolations(ROOM, [cab(3.3)], VOLTAGE, east)).toEqual([]);
    const south = wallUnitViolations(ROOM, [cab(0.05)], VOLTAGE, east);
    expect(south.map((v) => [v.type, v.direction, v.actualClearance])).toEqual([["side_clearance", "south", 0.05]]);
    const north = wallUnitViolations(ROOM, [cab(4 - 0.6 - 0.05)], VOLTAGE, east);
    expect(north.map((v) => [v.type, v.direction, v.actualClearance])).toEqual([["side_clearance", "north", 0.05]]);
    const short = wallUnitViolations({ ...ROOM, length: 1.2 }, [cab(3.3)], VOLTAGE, east);
    expect(short.map((v) => [v.type, v.standard, v.direction, v.actualClearance])).toEqual([
      ["working_space", "IEEE-484", "east", 0.75],
      ["working_space", "NEC-480", "east", 0.75],
    ]);
  });

  it("should keep floor units out of the wall unit's working-space zone", () => {
    const wall = cabinetAt(4.3);
    expect(intrudesWallUnitZone(wall, "north", floorAt(4.3, 0.914), VOLTAGE)).toBe(true);
    expect(intrudesWallUnitZone(wall, "north", floorAt(3.7, 0.914), VOLTAGE)).toBe(false);
    expect(intrudesWallUnitZone(wall, "north", floorAt(4.3, 0), VOLTAGE)).toBe(true);

    const result = validateWithWallUnit(makeInput([wall, floorAt(4.3, 0.9)]), { index: 0, front: "north" });
    const front = result.filter((v) => v.placementIndex === 0 && v.type === "working_space");
    expect(front.map((v) => [v.standard, v.actualClearance])).toEqual([["IEEE-484", 0.45], ["NEC-480", 0.45]]);
  });

  it("should return the validator's violations unchanged when there is no wall unit", () => {
    const input: ClearanceValidationInput = {
      room: { length: 10, width: 8, height: 3, doors: [], obstacles: [] },
      placements: [
        { x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5, label: "Rack A" },
        { x: 2, y: 2.9, width: 0.6, depth: 0.4, height: 0.5, label: "Rack B" },
        { x: 0.1, y: 0.1, width: 0.6, depth: 0.4, height: 0.5, label: "Rack C" },
      ],
      systemVoltage: 125,
    };
    const expected = validateClearances(input).violations;
    expect(expected.length).toBeGreaterThan(0);
    expect(validateWithWallUnit(input, null)).toEqual(expected);
  });

  describe("NEC Condition (EBATT-811 Sprint 2)", () => {
    const front1m = { ...ROOM, width: 1.45 };
    const inputAt = (condition?: 1 | 2 | 3): ClearanceValidationInput => ({
      room: front1m, placements: [cabinetAt(4.3)], systemVoltage: 400,
      ...(condition === undefined ? {} : { condition }),
    });

    it("should return the requested Condition's working space", () => {
      expect(wallUnitWorkingSpaceM(400, 1)).toBe(0.914);
      expect(wallUnitWorkingSpaceM(400, 2)).toBe(1.067);
      expect(wallUnitWorkingSpaceM(400, 3)).toBe(1.219);
      expect(wallUnitWorkingSpaceM(800, 1)).toBe(0.914);
      expect(wallUnitWorkingSpaceM(800, 2)).toBe(1.219);
      expect(wallUnitWorkingSpaceM(800, 3)).toBe(1.524);
      expect(wallUnitWorkingSpaceM(48, 1)).toBe(0.914);
      expect(wallUnitWorkingSpaceM(400)).toBe(wallUnitWorkingSpaceM(400, 3));
    });

    it("should keep the 601-1000 V cell as the above-1000 V placeholder at the requested Condition", () => {
      expect(wallUnitWorkingSpaceM(1200, 2)).toBe(1.219);
      expect(wallUnitWorkingSpaceM(1200, 3)).toBe(1.524);
    });

    it("should name the Condition in the NEC suggestion (A3)", () => {
      const narrow = { ...ROOM, width: 1.2 };
      const violations = wallUnitViolations(narrow, [cabinetAt(4.3)], 400, { index: 0, front: "north" }, 1);
      const nec = violations.find((v) => v.standard === "NEC-480");
      expect(nec?.requiredClearance).toBe(0.914);
      expect(nec?.suggestion).toContain("at Condition 1 per NEC Table 110.26(A)(1)");
    });

    it("should honour input.condition in validateWithWallUnit and default to 3", () => {
      const necFront = (condition?: 1 | 2 | 3) => validateWithWallUnit(inputAt(condition), { index: 0, front: "north" })
        .filter((v) => v.standard === "NEC-480" && v.type === "working_space");
      expect(necFront(1)).toEqual([]);
      expect(necFront(3).map((v) => v.requiredClearance)).toEqual([1.219]);
      expect(necFront(undefined)).toEqual(necFront(3));
    });
  });
});
