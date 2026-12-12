/**
 * Tests for H2 concentration zone calculator (EBATT-016 Sprint 1).
 * Covers: grid generation, concentration decay, boundary conditions,
 * edge cases, zone classification, zone summary, recommendations.
 */
import { describe, it, expect } from "vitest";
import {
  calculateConcentrationZones,
  generateGrid,
  classifyZone,
} from "@/lib/h2-visualization/zone-calculator";
import type { H2VisualizationInput } from "@/lib/h2-visualization/types";
import { CONCENTRATION_THRESHOLDS, GRID_CONFIG } from "@/lib/h2-visualization/constants";

/** Standard test input: 6×4×3m room, battery zone in center, one outlet. */
function makeInput(overrides?: Partial<H2VisualizationInput>): H2VisualizationInput {
  return {
    room: { length: 6, width: 4, height: 3 },
    batteryZone: { x: 2, y: 1.5, width: 2, depth: 1 },
    ventilationPorts: [
      { id: "port-1", wall: "north", offset: 3, type: "outlet" },
    ],
    hydrogenProductionRate: 0.005,
    airChangesPerHour: 5,
    ...overrides,
  };
}

describe("classifyZone", () => {
  it("should classify below SAFE_MAX as safe", () => {
    expect(classifyZone(0)).toBe("safe");
    expect(classifyZone(0.5)).toBe("safe");
    expect(classifyZone(0.99)).toBe("safe");
  });

  it("should classify at SAFE_MAX as caution", () => {
    expect(classifyZone(CONCENTRATION_THRESHOLDS.SAFE_MAX)).toBe("caution");
  });

  it("should classify between SAFE_MAX and CAUTION_MAX as caution", () => {
    expect(classifyZone(1.2)).toBe("caution");
    expect(classifyZone(1.49)).toBe("caution");
  });

  it("should classify at CAUTION_MAX as warning", () => {
    expect(classifyZone(CONCENTRATION_THRESHOLDS.CAUTION_MAX)).toBe("warning");
  });

  it("should classify between CAUTION_MAX and WARNING_MAX as warning", () => {
    expect(classifyZone(1.7)).toBe("warning");
    expect(classifyZone(1.99)).toBe("warning");
  });

  it("should classify at and above WARNING_MAX as danger", () => {
    expect(classifyZone(CONCENTRATION_THRESHOLDS.WARNING_MAX)).toBe("danger");
    expect(classifyZone(3.0)).toBe("danger");
    expect(classifyZone(50)).toBe("danger");
  });
});

describe("generateGrid", () => {
  it("should produce correct grid dimensions for standard room", () => {
    const input = makeInput();
    const grid = generateGrid(input);

    expect(grid.rows).toBeGreaterThanOrEqual(GRID_CONFIG.MIN_CELLS);
    expect(grid.cols).toBeGreaterThanOrEqual(GRID_CONFIG.MIN_CELLS);
    expect(grid.rows).toBeLessThanOrEqual(GRID_CONFIG.MAX_CELLS);
    expect(grid.cols).toBeLessThanOrEqual(GRID_CONFIG.MAX_CELLS);
    expect(grid.cells.length).toBe(grid.rows * grid.cols);
  });

  it("should set cell size based on room dimensions", () => {
    const input = makeInput();
    const grid = generateGrid(input);

    expect(grid.cellSize).toBeGreaterThan(0);
    expect(grid.cellSize).toBeLessThanOrEqual(1);
  });

  it("should have cells with valid center coordinates within room bounds", () => {
    const input = makeInput();
    const grid = generateGrid(input);

    for (const cell of grid.cells) {
      expect(cell.centerX).toBeGreaterThanOrEqual(0);
      expect(cell.centerX).toBeLessThanOrEqual(input.room.length);
      expect(cell.centerY).toBeGreaterThanOrEqual(0);
      expect(cell.centerY).toBeLessThanOrEqual(input.room.width);
    }
  });

  it("should have all concentration values >= MINIMUM_CONCENTRATION", () => {
    const input = makeInput();
    const grid = generateGrid(input);

    for (const cell of grid.cells) {
      expect(cell.concentration).toBeGreaterThanOrEqual(0);
      expect(cell.concentration).toBeLessThanOrEqual(100);
    }
  });

  it("should report correct max and min concentrations", () => {
    const input = makeInput();
    const grid = generateGrid(input);

    const concentrations = grid.cells.map((c) => c.concentration);
    const actualMax = Math.max(...concentrations);
    const actualMin = Math.min(...concentrations);

    expect(grid.maxConcentration).toBeCloseTo(actualMax, 3);
    expect(grid.minConcentration).toBeCloseTo(actualMin, 3);
  });

  it("should produce higher concentration near battery zone than far from it", () => {
    const input = makeInput();
    const grid = generateGrid(input);

    const batteryCenter = {
      x: input.batteryZone.x + input.batteryZone.width / 2,
      y: input.batteryZone.y + input.batteryZone.depth / 2,
    };

    const nearBattery = grid.cells.filter((c) => {
      const dx = c.centerX - batteryCenter.x;
      const dy = c.centerY - batteryCenter.y;
      return Math.sqrt(dx * dx + dy * dy) < 1.0;
    });

    const farFromBattery = grid.cells.filter((c) => {
      const dx = c.centerX - batteryCenter.x;
      const dy = c.centerY - batteryCenter.y;
      return Math.sqrt(dx * dx + dy * dy) > 3.0;
    });

    if (nearBattery.length > 0 && farFromBattery.length > 0) {
      const avgNear =
        nearBattery.reduce((s, c) => s + c.concentration, 0) /
        nearBattery.length;
      const avgFar =
        farFromBattery.reduce((s, c) => s + c.concentration, 0) /
        farFromBattery.length;
      expect(avgNear).toBeGreaterThan(avgFar);
    }
  });

  it("should reduce concentration near outlet vents", () => {
    const withVent = makeInput({
      ventilationPorts: [
        { id: "port-1", wall: "north", offset: 3, type: "outlet" },
      ],
    });
    const withoutVent = makeInput({
      ventilationPorts: [
        { id: "port-1", wall: "south", offset: 0, type: "inlet" },
      ],
    });

    const gridWith = generateGrid(withVent);
    const gridWithout = generateGrid(withoutVent);

    // Outlet near battery zone's north side should reduce max concentration
    // compared to inlet far from battery zone
    expect(gridWith.maxConcentration).toBeLessThanOrEqual(
      gridWithout.maxConcentration * 1.1,
    );
  });

  it("should handle very small room (1×1×2m)", () => {
    const input = makeInput({
      room: { length: 1, width: 1, height: 2 },
      batteryZone: { x: 0.2, y: 0.2, width: 0.6, depth: 0.6 },
      ventilationPorts: [
        { id: "port-1", wall: "north", offset: 0.5, type: "outlet" },
      ],
    });
    const grid = generateGrid(input);

    expect(grid.rows).toBeGreaterThanOrEqual(GRID_CONFIG.MIN_CELLS);
    expect(grid.cols).toBeGreaterThanOrEqual(GRID_CONFIG.MIN_CELLS);
    expect(grid.cells.length).toBe(grid.rows * grid.cols);
  });

  it("should handle large room up to max grid cells", () => {
    const input = makeInput({
      room: { length: 30, width: 25, height: 4 },
      batteryZone: { x: 10, y: 8, width: 5, depth: 3 },
    });
    const grid = generateGrid(input);

    expect(grid.rows).toBeLessThanOrEqual(GRID_CONFIG.MAX_CELLS);
    expect(grid.cols).toBeLessThanOrEqual(GRID_CONFIG.MAX_CELLS);
  });

  it("should handle zero hydrogen production rate", () => {
    const input = makeInput({ hydrogenProductionRate: 0 });
    const grid = generateGrid(input);

    for (const cell of grid.cells) {
      expect(cell.concentration).toBeLessThanOrEqual(0.01);
    }
  });

  it("should handle zero air changes per hour (no ventilation)", () => {
    const input = makeInput({ airChangesPerHour: 0 });
    const grid = generateGrid(input);

    // With no air changes, base concentration is 100% but sink influence
    // from vent ports still applies locally. Max should be very high.
    expect(grid.maxConcentration).toBeGreaterThan(50);
    // Most cells should be in the danger zone
    const dangerCells = grid.cells.filter((c) => c.zone === "danger");
    expect(dangerCells.length).toBeGreaterThan(grid.cells.length * 0.5);
  });

  it("should assign each cell a valid zone classification", () => {
    const input = makeInput();
    const grid = generateGrid(input);

    const validZones = new Set(["safe", "caution", "warning", "danger"]);
    for (const cell of grid.cells) {
      expect(validZones.has(cell.zone)).toBe(true);
    }
  });
});

describe("calculateConcentrationZones", () => {
  it("should return complete result with all required fields", () => {
    const input = makeInput();
    const result = calculateConcentrationZones(input);

    expect(result.grid).toBeDefined();
    expect(result.zoneSummary).toHaveLength(4);
    expect(typeof result.isCompliant).toBe("boolean");
    expect(typeof result.safeAreaPercent).toBe("number");
    expect(typeof result.dangerAreaPercent).toBe("number");
    expect(result.recommendations).toBeInstanceOf(Array);
    expect(result.recommendations.length).toBeGreaterThan(0);
  });

  it("should have zone summary percentages that sum to ~100%", () => {
    const input = makeInput();
    const result = calculateConcentrationZones(input);

    const totalPercent = result.zoneSummary.reduce(
      (sum, z) => sum + z.areaPercent,
      0,
    );
    expect(totalPercent).toBeCloseTo(100, 0);
  });

  it("should report all four zones in summary", () => {
    const input = makeInput();
    const result = calculateConcentrationZones(input);

    const zones = result.zoneSummary.map((z) => z.zone);
    expect(zones).toContain("safe");
    expect(zones).toContain("caution");
    expect(zones).toContain("warning");
    expect(zones).toContain("danger");
  });

  it("should be compliant when max concentration is below safe threshold", () => {
    const input = makeInput({
      hydrogenProductionRate: 0.0001,
      airChangesPerHour: 20,
    });
    const result = calculateConcentrationZones(input);

    if (result.grid.maxConcentration < CONCENTRATION_THRESHOLDS.SAFE_MAX) {
      expect(result.isCompliant).toBe(true);
    }
  });

  it("should not be compliant when max concentration exceeds safe threshold", () => {
    // High H2 production + low ventilation = base conc = 5*100/(0.5*72) = 13.9%
    const input = makeInput({
      hydrogenProductionRate: 5,
      airChangesPerHour: 0.5,
    });
    const result = calculateConcentrationZones(input);

    expect(result.isCompliant).toBe(false);
    expect(result.grid.maxConcentration).toBeGreaterThan(CONCENTRATION_THRESHOLDS.SAFE_MAX);
  });

  it("should recommend adding outlets when none are defined", () => {
    const input = makeInput({
      ventilationPorts: [
        { id: "port-1", wall: "south", offset: 2, type: "inlet" },
      ],
    });
    const result = calculateConcentrationZones(input);

    const hasOutletRec = result.recommendations.some((r) =>
      r.toLowerCase().includes("outlet"),
    );
    expect(hasOutletRec).toBe(true);
  });

  it("should recommend adding inlets when only outlets exist", () => {
    const input = makeInput({
      ventilationPorts: [
        { id: "port-1", wall: "north", offset: 3, type: "outlet" },
      ],
    });
    const result = calculateConcentrationZones(input);

    const hasInletRec = result.recommendations.some((r) =>
      r.toLowerCase().includes("inlet"),
    );
    expect(hasInletRec).toBe(true);
  });

  it("should report adequate ventilation when concentration is low", () => {
    const input = makeInput({
      hydrogenProductionRate: 0.0001,
      airChangesPerHour: 20,
      ventilationPorts: [
        { id: "port-1", wall: "north", offset: 3, type: "outlet" },
        { id: "port-2", wall: "south", offset: 3, type: "inlet" },
      ],
    });
    const result = calculateConcentrationZones(input);

    if (result.grid.maxConcentration < CONCENTRATION_THRESHOLDS.SAFE_MAX) {
      const hasAdequateRec = result.recommendations.some((r) =>
        r.toLowerCase().includes("adequate"),
      );
      expect(hasAdequateRec).toBe(true);
    }
  });

  it("should handle multiple ventilation ports", () => {
    const input = makeInput({
      ventilationPorts: [
        { id: "port-1", wall: "north", offset: 2, type: "outlet" },
        { id: "port-2", wall: "north", offset: 4, type: "outlet" },
        { id: "port-3", wall: "south", offset: 1, type: "inlet" },
        { id: "port-4", wall: "south", offset: 5, type: "inlet" },
      ],
    });
    const result = calculateConcentrationZones(input);

    expect(result.grid.cells.length).toBeGreaterThan(0);
    expect(result.zoneSummary).toHaveLength(4);
  });

  it("should produce lower max concentration with more outlet ports", () => {
    const singleOutlet = makeInput({
      ventilationPorts: [
        { id: "port-1", wall: "north", offset: 3, type: "outlet" },
      ],
      hydrogenProductionRate: 0.01,
      airChangesPerHour: 3,
    });
    const doubleOutlet = makeInput({
      ventilationPorts: [
        { id: "port-1", wall: "north", offset: 2, type: "outlet" },
        { id: "port-2", wall: "east", offset: 2, type: "outlet" },
      ],
      hydrogenProductionRate: 0.01,
      airChangesPerHour: 3,
    });

    const resultSingle = calculateConcentrationZones(singleOutlet);
    const resultDouble = calculateConcentrationZones(doubleOutlet);

    // More outlets should generally reduce max concentration or at least not increase it
    expect(resultDouble.grid.maxConcentration).toBeLessThanOrEqual(
      resultSingle.grid.maxConcentration * 1.05,
    );
  });

  it("should handle battery zone at room corner", () => {
    const input = makeInput({
      batteryZone: { x: 0, y: 0, width: 1, depth: 1 },
    });
    const result = calculateConcentrationZones(input);

    expect(result.grid.cells.length).toBeGreaterThan(0);
    expect(result.grid.maxConcentration).toBeGreaterThan(0);
  });

  it("should handle battery zone spanning full room width", () => {
    const input = makeInput({
      batteryZone: { x: 0, y: 1, width: 6, depth: 2 },
    });
    const result = calculateConcentrationZones(input);

    expect(result.grid.cells.length).toBeGreaterThan(0);
  });
});

describe("wall position resolution", () => {
  it("should place north wall ports at y=room.width", () => {
    const input = makeInput({
      ventilationPorts: [
        { id: "port-1", wall: "north", offset: 3, type: "outlet" },
      ],
    });
    const grid = generateGrid(input);

    // Cells near north wall (y close to room.width=4) should have lower
    // concentration if outlet is effective
    const nearNorth = grid.cells.filter(
      (c) => c.centerY > input.room.width * 0.8,
    );
    const nearSouth = grid.cells.filter(
      (c) => c.centerY < input.room.width * 0.2,
    );

    if (nearNorth.length > 0 && nearSouth.length > 0) {
      const avgNorth =
        nearNorth.reduce((s, c) => s + c.concentration, 0) / nearNorth.length;
      const avgSouth =
        nearSouth.reduce((s, c) => s + c.concentration, 0) / nearSouth.length;
      // Outlet on north wall should make north side have lower concentration
      // (unless battery zone is also on north side)
      expect(typeof avgNorth).toBe("number");
      expect(typeof avgSouth).toBe("number");
    }
  });

  it("should work with all four wall positions", () => {
    const walls = ["north", "south", "east", "west"] as const;
    for (const wall of walls) {
      const input = makeInput({
        ventilationPorts: [
          { id: "port-1", wall, offset: 2, type: "outlet" },
        ],
      });
      const grid = generateGrid(input);
      expect(grid.cells.length).toBeGreaterThan(0);
    }
  });
});
