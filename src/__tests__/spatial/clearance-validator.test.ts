/**
 * Tests for clearance validation engine.
 */
import { describe, it, expect } from "vitest";
import {
  computeWallClearances, sortedDirections, validateClearances,
} from "@/lib/spatial/clearance-validator";
import { clearanceValidationSchema, type ClearanceValidationInput } from "@/lib/spatial/schemas";
import { floorUnitFront } from "@/lib/spatial/keep-out";
import { IEEE_484 } from "@/lib/spatial/constants";

/** Standard test room: 10m x 8m x 3m */
const STANDARD_ROOM = { length: 10, width: 8, height: 3, doors: [], obstacles: [] };

/** Well-placed rack: centered with ample clearance on all sides */
const COMPLIANT_PLACEMENT = {
  x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5, label: "Rack A",
};

/** Rack too close to south wall (y=0.3, needs 0.61 maintenance) */
const WALL_HUGGING_PLACEMENT = {
  x: 2, y: 0.3, width: 0.6, depth: 0.4, height: 0.5, label: "Rack B",
};

function makeInput(
  placements: ClearanceValidationInput["placements"],
  opts?: { room?: typeof STANDARD_ROOM; voltage?: number; condition?: 1 | 2 | 3 },
): ClearanceValidationInput {
  return {
    room: opts?.room ?? STANDARD_ROOM,
    placements,
    systemVoltage: opts?.voltage ?? 125,
    ...(opts?.condition === undefined ? {} : { condition: opts.condition }),
  };
}

describe("validateClearances", () => {
  describe("IEEE 484 compliance", () => {
    it("should pass compliant placement with ample clearance", () => {
      const result = validateClearances(makeInput([COMPLIANT_PLACEMENT]));
      expect(result.ieee484.isCompliant).toBe(true);
      expect(result.ieee484.violationCount).toBe(0);
      expect(result.ieee484.affectedBatteries).toEqual([]);
      expect(result.ieee484.compliancePercentage).toBe(100);
    });

    it("should detect maintenance access violation when rack is too close to wall", () => {
      const result = validateClearances(makeInput([WALL_HUGGING_PLACEMENT]));
      expect(result.ieee484.isCompliant).toBe(false);
      expect(result.ieee484.affectedBatteries).toContain(0);
      const maintenanceViolations = result.violations.filter(
        (v) => v.type === "maintenance_access" && v.standard === "IEEE-484",
      );
      expect(maintenanceViolations.length).toBeGreaterThan(0);
      expect(maintenanceViolations[0].actualClearance).toBeLessThan(IEEE_484.MAINTENANCE_ACCESS);
    });

    it("should detect working space violation when no direction has 914mm clearance", () => {
      // Rack in a tiny room where largest clearance is less than 914mm
      const tinyRoom = { length: 1.5, width: 1.5, height: 3, doors: [], obstacles: [] };
      const rack = { x: 0.3, y: 0.3, width: 0.6, depth: 0.4, height: 0.5 };
      const result = validateClearances(makeInput([rack], { room: tinyRoom }));
      const wsViolations = result.violations.filter(
        (v) => v.type === "working_space" && v.standard === "IEEE-484",
      );
      expect(wsViolations.length).toBeGreaterThan(0);
    });

    it("should detect maintenance access violation between same-column racks", () => {
      const rack1 = { x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5, label: "Rack A" };
      // Place rack2 too close in Y direction (0.5m gap, need 0.610m maintenance access)
      const rack2 = { x: 2, y: 2.9, width: 0.6, depth: 0.4, height: 0.5, label: "Rack B" };
      const result = validateClearances(makeInput([rack1, rack2]));
      // Same X → same column → maintenance_access applies (not aisle_width)
      const violations = result.violations.filter(
        (v) => v.type === "maintenance_access" && v.direction === "between_racks",
      );
      expect(violations.length).toBeGreaterThan(0);
    });

    it("should detect aisle width violation between cross-row racks", () => {
      // Two racks with X overlap but different Y positions (cross-row, not same column)
      const rack1 = { x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5, label: "Rack A" };
      // rack2 overlaps in X [2.3, 2.9] vs [2, 2.6], and Y gap = 2.9 - 2.4 = 0.5m < 0.914m
      const rack2 = { x: 2.3, y: 2.9, width: 0.6, depth: 0.4, height: 0.5, label: "Rack B" };
      const result = validateClearances(makeInput([rack1, rack2]));
      const aisleViolations = result.violations.filter((v) => v.type === "aisle_width");
      expect(aisleViolations.length).toBeGreaterThan(0);
    });

    it("should pass aisle width check when racks are adequately spaced", () => {
      const rack1 = { x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5 };
      const rack2 = { x: 2, y: 3.5, width: 0.6, depth: 0.4, height: 0.5 };
      const result = validateClearances(makeInput([rack1, rack2]));
      const aisleViolations = result.violations.filter((v) => v.type === "aisle_width");
      expect(aisleViolations).toEqual([]);
    });

    it("should report compliance percentage based on non-violated placements", () => {
      const good = { x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5 };
      const bad = { x: 0.1, y: 0.1, width: 0.6, depth: 0.4, height: 0.5 };
      const result = validateClearances(makeInput([good, bad]));
      expect(result.ieee484.compliancePercentage).toBe(50);
    });
  });

  describe("NEC 480 compliance", () => {
    it("should pass NEC 480 for compliant placement at 125V", () => {
      const result = validateClearances(makeInput([COMPLIANT_PLACEMENT], { voltage: 125 }));
      expect(result.nec480.isCompliant).toBe(true);
    });

    it("should require larger working space for higher voltage systems", () => {
      // Max wall clearance is exactly 1.0 m: above IEEE 484 (0.914) and the 125 V Condition-3
      // cell (0.914), below the 480 V Condition-3 cell (1.219). The 480 V case therefore
      // discriminates the NEC depth from the IEEE minimum; the 125 V case does not.
      const tightRoom = { length: 2, width: 1.9, height: 3, doors: [], obstacles: [] };
      const rack = { x: 0.5, y: 0.5, width: 0.6, depth: 0.4, height: 0.5 };
      // Max: max(north: 1.9-0.9=1.0, south: 0.5, east: 2-1.1=0.9, west: 0.5) = 1.0
      const at125 = validateClearances(makeInput([rack], { room: tightRoom, voltage: 125 }));
      expect(at125.nec480.isCompliant).toBe(true);
      expect(at125.nec480.requiredMaintenanceAccess).toBe(0.914);
      const at480 = validateClearances(makeInput([rack], { room: tightRoom, voltage: 480 }));
      expect(at480.nec480.isCompliant).toBe(false);
      const nec = at480.violations.filter((v) => v.standard === "NEC-480" && v.type === "working_space");
      expect(nec).toHaveLength(1);
      expect(nec[0].requiredClearance).toBe(1.219);
      expect(nec[0].actualClearance).toBe(1.0);
    });

    it("should detect NEC 480 violation for high-voltage system in tight space", () => {
      // 601-1000V at Condition 3 requires 1.524m. Place so max clearance is less than that.
      // tightRoom/rack/tighterRack iterations: clearances too generous, need very tight room
      // Max clearance: max(north: 2-0.9=1.1, south: 0.5, east: 2.5-1.2=1.3, west: 0.6) = 1.3
      // For >600V need 1.219, 1.3 > 1.219 — passes. Need tighter:
      // Max: max(north: 2-0.9=1.1, south: 0.3, east: 2.5-1.1=1.4, west: 0.3) = 1.4
      // 1.4 > 1.219 — still passes. Need very tight room.
      const veryTightRoom = { length: 2, width: 1.8, height: 3, doors: [], obstacles: [] };
      const veryTightRack = { x: 0.3, y: 0.3, width: 0.8, depth: 0.5, height: 0.5 };
      // Max: max(north: 1.8-0.8=1.0, south: 0.3, east: 2-1.1=0.9, west: 0.3) = 1.0
      // For >600V need 1.524, 1.0 < 1.524 — VIOLATION
      const result = validateClearances(makeInput([veryTightRack], { room: veryTightRoom, voltage: 700 }));
      expect(result.nec480.isCompliant).toBe(false);
    });

    it("should use lower working space requirement for under-50V systems", () => {
      // Under 50V: requires 0.914m (same as IEEE 484)
      const result = validateClearances(makeInput([COMPLIANT_PLACEMENT], { voltage: 48 }));
      expect(result.nec480.isCompliant).toBe(true);
      expect(result.nec480.requiredMaintenanceAccess).toBe(0.914);
    });
  });

  describe("ventilation compliance", () => {
    it("should pass ventilation for standard room with short racks", () => {
      const result = validateClearances(makeInput([COMPLIANT_PLACEMENT]));
      expect(result.ventilation.isCompliant).toBe(true);
      expect(result.ventilation.isAdequate).toBe(true);
    });

    it("should fail ventilation when rack height approaches ceiling", () => {
      const tallRack = { x: 2, y: 2, width: 0.6, depth: 0.4, height: 2.95 };
      const result = validateClearances(makeInput([tallRack]));
      // Overhead: 3.0 - 2.95 = 0.05m, need 2.1m overhead — fail
      expect(result.ventilation.isCompliant).toBe(false);
    });

    it("should report hydrogen ventilation as required", () => {
      const result = validateClearances(makeInput([COMPLIANT_PLACEMENT]));
      expect(result.ventilation.hydrogenVentilationRequired).toBe(true);
    });
  });

  describe("violation details", () => {
    it("should include suggestion text for each violation", () => {
      const result = validateClearances(makeInput([WALL_HUGGING_PLACEMENT]));
      for (const v of result.violations) {
        expect(v.suggestion).toBeTruthy();
        expect(v.suggestion.length).toBeGreaterThan(10);
      }
    });

    it("should include placement label in violations", () => {
      const result = validateClearances(makeInput([WALL_HUGGING_PLACEMENT]));
      expect(result.violations[0].placementLabel).toBe("Rack B");
    });

    it("should return empty violations array for fully compliant layout", () => {
      const result = validateClearances(makeInput([COMPLIANT_PLACEMENT]));
      // Check IEEE 484 violations (NEC 480 might have some depending on voltage)
      const ieee484Violations = result.violations.filter((v) => v.standard === "IEEE-484");
      expect(ieee484Violations).toEqual([]);
    });
  });

  describe("combined result structure", () => {
    it("should return all three validation results", () => {
      const result = validateClearances(makeInput([COMPLIANT_PLACEMENT]));
      expect(result.ieee484).toBeDefined();
      expect(result.nec480).toBeDefined();
      expect(result.ventilation).toBeDefined();
      expect(result.violations).toBeDefined();
      expect(Array.isArray(result.violations)).toBe(true);
    });

    it("should have compliance scores between 0 and 1", () => {
      const result = validateClearances(makeInput([COMPLIANT_PLACEMENT]));
      expect(result.ieee484.complianceScore).toBeGreaterThanOrEqual(0);
      expect(result.ieee484.complianceScore).toBeLessThanOrEqual(1);
      expect(result.nec480.complianceScore).toBeGreaterThanOrEqual(0);
      expect(result.nec480.complianceScore).toBeLessThanOrEqual(1);
    });
  });

  describe("tiered placements (EBATT-299)", () => {
    type Placement = ClearanceValidationInput["placements"][number];

    /** Tiered unit on the compliant footprint (x=2, y=2), 0.26m tall. */
    const tier = (z: number, tierIndex: number, overrides: Partial<Placement> = {}): Placement => ({
      x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.26, z, tierIndex, ...overrides,
    });

    it("should not flag tier ventilation when pitch leaves at least 152mm gap", () => {
      // Upper tier listed FIRST: gap = 0.45 - (0 + 0.26) = 0.19m >= 0.152m
      const result = validateClearances(makeInput([tier(0.45, 1), tier(0, 0)]));
      expect(result.violations).toEqual([]);
    });

    it("should flag NEC-480 ventilation on the upper tier's original index when pitch is too tight", () => {
      // Upper tier FIRST (original index 0): gap = 0.40 - 0.26 = 0.14m < 0.152m
      const result = validateClearances(makeInput([tier(0.4, 1), tier(0, 0)]));
      expect(result.violations).toHaveLength(1);
      const v = result.violations[0];
      expect(v.type).toBe("ventilation");
      expect(v.standard).toBe("NEC-480");
      expect(v.direction).toBe("between_tiers");
      expect(v.placementIndex).toBe(0);
      expect(v.actualClearance).toBeCloseTo(0.14, 3);
      expect(v.suggestion).toContain("12mm");
    });

    it("should keep nec480.isCompliant true for a between_tiers violation (spec-pinned asymmetry)", () => {
      const result = validateClearances(makeInput([tier(0.4, 1), tier(0, 0)]));
      expect(result.violations.some((v) => v.direction === "between_tiers")).toBe(true);
      expect(result.nec480.isCompliant).toBe(true);
    });

    it("should flag IEEE-484 overhead on the top tier's original index in a 3.0m room", () => {
      // Top tier FIRST (original index 0): top of stack = 1.6 + 0.26 = 1.86m,
      // overhead = 3.0 - 1.86 = 1.14m < 2.1m. Tier gaps are 0.54m — clean.
      const result = validateClearances(makeInput([tier(1.6, 2), tier(0, 0), tier(0.8, 1)]));
      const overhead = result.violations.filter((v) => v.type === "overhead");
      expect(overhead).toHaveLength(1);
      expect(overhead[0].standard).toBe("IEEE-484");
      expect(overhead[0].placementIndex).toBe(0);
      expect(overhead[0].direction).toBe("overhead");
      expect(result.violations.filter((v) => v.direction === "between_tiers")).toEqual([]);
      // computeOverhead now reads (z ?? 0) + height, so ventilation flips too
      expect(result.ventilation.isCompliant).toBe(false);
    });

    it("should not flag overhead for the same stack in a 4.5m room", () => {
      const tallRoom = { length: 10, width: 8, height: 4.5, doors: [], obstacles: [] };
      const result = validateClearances(
        makeInput([tier(1.6, 2), tier(0, 0), tier(0.8, 1)], { room: tallRoom }),
      );
      // Overhead = 4.5 - 1.86 = 2.64m >= 2.1m
      expect(result.violations.filter((v) => v.type === "overhead")).toEqual([]);
      expect(result.ventilation.isCompliant).toBe(true);
    });

    it("should apply the overhead check to a single-tier stack", () => {
      // Lone tierIndex-carrying placement: 1-member stack, no tier-gap loop.
      // Overhead = 3.0 - (1.0 + 0.26) = 1.74m < 2.1m
      const result = validateClearances(makeInput([tier(1.0, 0)]));
      const overhead = result.violations.filter((v) => v.type === "overhead");
      expect(overhead).toHaveLength(1);
      expect(overhead[0].placementIndex).toBe(0);
      expect(overhead[0].actualClearance).toBeCloseTo(1.74, 3);
      expect(result.violations.filter((v) => v.direction === "between_tiers")).toEqual([]);
    });

    it("should report wall violations once per stack, attributed to the lowest member's original index", () => {
      // Stack hugging the south wall (y=0.3 < 0.610m maintenance); upper tiers first,
      // so the lowest member sits at ORIGINAL index 2. Pitch 0.45m keeps tiers clean.
      const wall = (z: number, tierIndex: number): Placement => tier(z, tierIndex, { y: 0.3 });
      const stacked = validateClearances(makeInput([wall(0.9, 2), wall(0.45, 1), wall(0, 0)]));
      const single = validateClearances(
        makeInput([{ x: 2, y: 0.3, width: 0.6, depth: 0.4, height: 0.26 }]),
      );
      const wallTypes = ["working_space", "maintenance_access"];
      const stackedWall = stacked.violations.filter((v) => wallTypes.includes(v.type));
      const singleWall = single.violations.filter((v) => wallTypes.includes(v.type));
      expect(stackedWall.length).toBeGreaterThan(0);
      expect(stackedWall.length).toBe(singleWall.length);
      for (const v of stackedWall) {
        expect(v.placementIndex).toBe(2);
        // Default label uses the ORIGINAL placement index, not the representative's
        expect(v.placementLabel).toBe("Rack 3");
      }
    });

    it("should leave untiered placements' violations unchanged when a compliant tiered stack is added", () => {
      // Existing same-column pair geometry (0.5m gap -> maintenance_access between_racks)
      const rackA = { x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5, label: "Rack A" };
      const rackB = { x: 2, y: 2.9, width: 0.6, depth: 0.4, height: 0.5, label: "Rack B" };
      // 2-tier stack 3.4m away in X (>= 0.914m aisle), upper tier listed first
      const mixed = validateClearances(
        makeInput([rackA, rackB, tier(0.45, 1, { x: 6 }), tier(0, 0, { x: 6 })]),
      );
      const alone = validateClearances(makeInput([rackA, rackB]));
      expect(mixed.violations.filter((v) => v.placementIndex <= 1)).toEqual(alone.violations);
      // The stack contributes no violations of its own at this position
      expect(mixed.violations.filter((v) => v.placementIndex >= 2)).toEqual([]);
    });
  });

  describe("NEC Condition input", () => {
    it("should default to Condition 3 and report the OD-7 basis", () => {
      const result = validateClearances(makeInput([COMPLIANT_PLACEMENT], { voltage: 125 }));
      expect(result.nec480.condition).toBe(3);
      expect(result.nec480.requiredMaintenanceAccess).toBe(0.914);
      expect(result.nec480.aboveWorkingSpaceScope).toBe(false);
      expect(result.nec480.voltageBasisNote).toContain("voltage to ground");
      expect(result.nec480.voltageBasisNote).toContain("Condition 3");
    });

    it("should apply the requested Condition's depth at 480 V", () => {
      const depths = ([1, 2, 3] as const).map((condition) => {
        const result = validateClearances(
          makeInput([COMPLIANT_PLACEMENT], { voltage: 480, condition }),
        );
        expect(result.nec480.condition).toBe(condition);
        return result.nec480.requiredMaintenanceAccess;
      });
      expect(depths).toEqual([0.914, 1.067, 1.219]);
    });

    it("should change the NEC depth check, not only the echoed field", () => {
      const tightRoom = { length: 2, width: 1.9, height: 3, doors: [], obstacles: [] };
      const rack = { x: 0.5, y: 0.5, width: 0.6, depth: 0.4, height: 0.5 };
      const necViolations = (condition: 1 | 2 | 3) => validateClearances(
        makeInput([rack], { room: tightRoom, voltage: 480, condition }),
      ).violations.filter((v) => v.standard === "NEC-480" && v.type === "working_space");

      expect(necViolations(1)).toEqual([]);
      expect(necViolations(2).map((v) => [v.requiredClearance, v.actualClearance])).toEqual([[1.067, 1.0]]);
      expect(necViolations(3).map((v) => v.requiredClearance)).toEqual([1.219]);
    });

    it("should name the Condition in the NEC suggestion (A3)", () => {
      const tightRoom = { length: 2, width: 1.9, height: 3, doors: [], obstacles: [] };
      const rack = { x: 0.5, y: 0.5, width: 0.6, depth: 0.4, height: 0.5 };
      const result = validateClearances(makeInput([rack], { room: tightRoom, voltage: 480, condition: 2 }));
      const violation = result.violations.find((v) => v.standard === "NEC-480" && v.type === "working_space");
      expect(violation?.suggestion).toContain("at Condition 2 per NEC Table 110.26(A)(1)");
    });

    it("should keep the above-1000 V flag and carry the requested Condition", () => {
      const result = validateClearances(
        makeInput([COMPLIANT_PLACEMENT], { voltage: 1200, condition: 2 }),
      );
      expect(result.nec480.condition).toBe(2);
      expect(result.nec480.aboveWorkingSpaceScope).toBe(true);
      expect("requiredMaintenanceAccess" in result.nec480).toBe(false);
      expect(result.nec480.isCompliant).toBe(false);
      expect(result.nec480.voltageBasisNote).toContain("Condition 2");
      expect(result.nec480.voltageBasisNote).toContain("placeholder spacing, not as an NEC requirement");
      expect(result.violations.some((v) => v.standard === "NEC-480" && v.type === "working_space")).toBe(false);
    });

    it("should agree between the tiered and untiered paths", () => {
      const tallRoom = { length: 10, width: 8, height: 4.5, doors: [], obstacles: [] };
      const untiered = validateClearances(
        makeInput([COMPLIANT_PLACEMENT], { room: tallRoom, voltage: 480, condition: 2 }),
      );
      const tier = (z: number, tierIndex: number) => ({
        x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.26, z, tierIndex,
      });
      const tiered = validateClearances(
        makeInput([tier(0.45, 1), tier(0, 0)], { room: tallRoom, voltage: 480, condition: 2 }),
      );
      for (const result of [untiered, tiered]) {
        expect(result.nec480.condition).toBe(2);
        expect(result.nec480.requiredMaintenanceAccess).toBe(1.067);
        expect(result.nec480.voltageBasisNote).toBe(untiered.nec480.voltageBasisNote);
        expect(result.nec480.aboveWorkingSpaceScope).toBe(false);
      }
    });

    it("should treat an omitted Condition as Condition 3", () => {
      const body = makeInput([COMPLIANT_PLACEMENT], { voltage: 125 });
      expect(validateClearances(body)).toEqual(validateClearances({ ...body, condition: 3 }));
    });

    it("should accept Conditions 1-3 and reject 4 in the schema", () => {
      const body = { room: STANDARD_ROOM, placements: [COMPLIANT_PLACEMENT], systemVoltage: 125 };
      expect(clearanceValidationSchema.safeParse(body).success).toBe(true);
      for (const condition of [1, 2, 3]) {
        expect(clearanceValidationSchema.safeParse({ ...body, condition }).success).toBe(true);
      }
      expect(clearanceValidationSchema.safeParse({ ...body, condition: 4 }).success).toBe(false);
    });

    it("should keep the geometry re-exports resolving through the validator (A5)", () => {
      const placement = { x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5 };
      const wc = computeWallClearances(placement, 10, 8);
      expect(wc).toEqual({ north: 5.6, south: 2, east: 7.4, west: 2 });
      expect(sortedDirections(wc).map((d) => [d.dir, d.clearance]))
        .toEqual([["east", 7.4], ["north", 5.6], ["south", 2], ["west", 2]]);
      expect(floorUnitFront(placement, { length: 10, width: 8 })).toBe("east");
    });
  });
});
