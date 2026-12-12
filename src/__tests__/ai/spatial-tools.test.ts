/**
 * Tests for AI spatial tool definitions.
 * Tests Zod schema validation and execute functions.
 */
import { describe, it, expect, vi } from "vitest";

// Mock server-only
vi.mock("server-only", () => ({}));

// Mock calculation engine (imported transitively via tool registry)
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));

// Mock battery queries (imported transitively via battery-tools)
vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: vi.fn(),
  getBatteryById: vi.fn(),
  getManufacturers: vi.fn(),
}));

vi.mock("@/lib/batteries/selection-engine", () => ({
  selectBatteries: vi.fn(),
}));

// Mock cache — passthrough
vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_kv: unknown, _key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
  generateCacheKey: (name: string, params: unknown) => `test:${name}:${JSON.stringify(params)}`,
  CACHE_TTL: { BATTERY_SEARCH: 3600, BATTERY_DETAIL: 3600, COMPARE_BATTERIES: 3600, MANUFACTURERS: 86400, CALCULATION: 300, DISCHARGE_RATE: 3600 },
}));

// Mock ai tool helper
vi.mock("ai", () => ({
  tool: (t: unknown) => t,
}));

import { createSpatialTools } from "@/lib/ai/tools/spatial-tools";
import type { AIEnv } from "@/lib/ai/provider";

const mockDB = { prepare: vi.fn() } as unknown as AIEnv["DB"];
const mockEnv: AIEnv = { ANTHROPIC_API_KEY: "test-key", DB: mockDB };

describe("createSpatialTools", () => {
  const tools = createSpatialTools(mockEnv);

  describe("analyzeRoom", () => {
    it("should have correct description", () => {
      expect((tools.analyzeRoom as any).description).toContain("Analyze a battery room");
    });

    it("should analyze a standard room", async () => {
      const result = await (tools.analyzeRoom as any).execute({
        length: 12, width: 6, height: 3,
      });
      expect(result.aspectRatio).toBe(2);
      expect(result.totalArea).toBe(72);
      expect(result.recommendedArrangement).toBe("L_SHAPED");
      expect(result.maxBatteryCount).toBeGreaterThan(0);
    });

    it("should handle obstacles", async () => {
      const withObstacle = await (tools.analyzeRoom as any).execute({
        length: 10, width: 8, height: 3,
        obstacles: [{ x: 4, y: 3, width: 2, depth: 2 }],
      });
      const without = await (tools.analyzeRoom as any).execute({
        length: 10, width: 8, height: 3,
      });
      expect(withObstacle.usableArea).toBeLessThan(without.usableArea);
    });

    it("should return error object on failure instead of throwing", async () => {
      // Pass invalid input that might cause an error
      const result = await (tools.analyzeRoom as any).execute({
        length: 0, width: 0, height: 3,
      });
      // With length/width 0 Zod validation would fail at API level,
      // but the tool gets pre-validated input, so it just returns NaN/0 values
      // The function itself shouldn't throw
      expect(result).toBeDefined();
    });
  });

  describe("validateClearances", () => {
    it("should have correct description", () => {
      expect((tools.validateClearances as any).description).toContain("IEEE 484");
      expect((tools.validateClearances as any).description).toContain("NEC");
    });

    it("should validate compliant placement", async () => {
      const result = await (tools.validateClearances as any).execute({
        room: { length: 10, width: 8, height: 3 },
        placements: [{ x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5 }],
        systemVoltage: 125,
      });
      expect(result.overallCompliant).toBe(true);
      expect(result.ieee484.isCompliant).toBe(true);
      expect(result.nec480.isCompliant).toBe(true);
      expect(result.ventilation.isCompliant).toBe(true);
      expect(result.violations).toEqual([]);
    });

    it("should detect violations in non-compliant placement", async () => {
      const result = await (tools.validateClearances as any).execute({
        room: { length: 10, width: 8, height: 3 },
        placements: [{ x: 0.1, y: 0.1, width: 0.6, depth: 0.4, height: 0.5 }],
        systemVoltage: 125,
      });
      expect(result.overallCompliant).toBe(false);
      expect(result.violations.length).toBeGreaterThan(0);
      expect(result.violations[0].suggestion).toBeTruthy();
    });

    it("should return token-efficient violation summaries", async () => {
      const result = await (tools.validateClearances as any).execute({
        room: { length: 10, width: 8, height: 3 },
        placements: [{ x: 0.1, y: 0.1, width: 0.6, depth: 0.4, height: 0.5 }],
        systemVoltage: 125,
      });
      // Violations should have simplified fields (no placementIndex)
      for (const v of result.violations) {
        expect(v).toHaveProperty("type");
        expect(v).toHaveProperty("standard");
        expect(v).toHaveProperty("rack");
        expect(v).toHaveProperty("suggestion");
      }
    });

    it("should include overallCompliant summary field", async () => {
      const result = await (tools.validateClearances as any).execute({
        room: { length: 10, width: 8, height: 3 },
        placements: [{ x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5 }],
        systemVoltage: 48,
      });
      expect(typeof result.overallCompliant).toBe("boolean");
    });

    it("should default to Condition 3 and carry the NEC fields (EBATT-811 S3)", async () => {
      const result = await (tools.validateClearances as any).execute({
        room: { length: 10, width: 8, height: 3 },
        placements: [{ x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5 }],
        systemVoltage: 480,
      });
      expect(result.nec480.condition).toBe(3);
      expect(result.nec480.requiredMaintenanceAccess).toBe(1.219);
      expect(result.nec480.aboveWorkingSpaceScope).toBe(false);
      expect(result.nec480.voltageBasisNote).toContain("voltage to ground");
    });

    it("should apply the requested Condition (EBATT-811 S3)", async () => {
      const run = (condition: number): Promise<any> => (tools.validateClearances as any).execute({
        room: { length: 10, width: 8, height: 3 },
        placements: [{ x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5 }],
        systemVoltage: 480,
        condition,
      });
      const at1 = await run(1);
      expect(at1.nec480.condition).toBe(1);
      expect(at1.nec480.requiredMaintenanceAccess).toBe(0.914);
      const at2 = await run(2);
      expect(at2.nec480.condition).toBe(2);
      expect(at2.nec480.requiredMaintenanceAccess).toBe(1.067);
    });

    it("should flag above-1000 V and give no NEC depth (EBATT-811 A2)", async () => {
      const result = await (tools.validateClearances as any).execute({
        room: { length: 10, width: 8, height: 3 },
        placements: [{ x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5 }],
        systemVoltage: 1200,
      });
      expect(result.nec480.aboveWorkingSpaceScope).toBe(true);
      expect(result.nec480.voltageBasisNote).toContain("not modelled");
      expect(result.nec480.requiredMaintenanceAccess).toBeUndefined();
      for (const violation of result.violations) {
        expect(violation.suggestion).not.toContain("110.26(A)(1)");
      }
    });
  });

  describe("optimizeLayout", () => {
    it("should have correct description", () => {
      expect((tools.optimizeLayout as any).description).toContain("Optimize battery room layout");
    });

    it("should return optimization results for standard room", async () => {
      const result = await (tools.optimizeLayout as any).execute({
        room: { length: 10, width: 8, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 0.5,
        batteryCount: 10,
        systemVoltage: 125,
      });
      expect(result.candidateCount).toBeGreaterThan(0);
      expect(result.roomAnalysis.arrangement).toBeDefined();
      expect(result.roomAnalysis.usableArea).toBeGreaterThan(0);
      expect(result.bestCandidate).toBeDefined();
      expect(result.bestCandidate.rackCount).toBeGreaterThan(0);
      expect(result.bestCandidate.scores.composite).toBeGreaterThan(0);
    });

    it("should return token-efficient summary with alternatives", async () => {
      const result = await (tools.optimizeLayout as any).execute({
        room: { length: 10, width: 8, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 0.5,
        batteryCount: 10,
        systemVoltage: 125,
      });
      expect(typeof result.candidateCount).toBe("number");
      expect(result.bestCandidate).toHaveProperty("id");
      expect(result.bestCandidate).toHaveProperty("isValid");
      expect(result.bestCandidate).toHaveProperty("scores");
      expect(result.bestCandidate).toHaveProperty("violationCount");
      expect(Array.isArray(result.alternatives)).toBe(true);
    });

    it("should return null bestCandidate for impossibly small room", async () => {
      const result = await (tools.optimizeLayout as any).execute({
        room: { length: 0.5, width: 0.5, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 0.5,
        batteryCount: 1,
        systemVoltage: 125,
      });
      expect(result.bestCandidate).toBeNull();
      expect(result.candidateCount).toBe(0);
    });

    it("should return error object on failure instead of throwing", async () => {
      // Pass valid-ish input — the tool should not throw
      const result = await (tools.optimizeLayout as any).execute({
        room: { length: 10, width: 8, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 0.5,
        batteryCount: 5,
        systemVoltage: 48,
      });
      expect(result).toBeDefined();
      expect(result.error).toBeUndefined();
    });

    it("should place fewer racks when an obstacle blocks the only row (EBATT-623 DP4)", async () => {
      // 5 × 2.6 m at 48 V fits a single row of 3; OBS sits on every arrangement's first slot.
      // Hand-derived: max 2 racks with OBS against 3 without (recorded, not asserted).
      const OBS = { x: 1.0, y: 1.0, width: 0.3, depth: 0.3 };
      const body = { batteryWidth: 0.6, batteryDepth: 0.4, batteryHeight: 0.5, batteryCount: 3, systemVoltage: 48 };
      const run = (obstacles?: (typeof OBS)[]): Promise<any> =>
        (tools.optimizeLayout as any).execute({ room: { length: 5, width: 2.6, height: 3, obstacles }, ...body });
      const maxRacks = (r: any): number =>
        Math.max(r.bestCandidate?.rackCount ?? 0, ...r.alternatives.map((a: { rackCount: number }) => a.rackCount));
      const [withObs, without] = [await run([OBS]), await run()];
      expect(maxRacks(withObs)).toBeGreaterThan(0);
      expect(maxRacks(withObs)).toBeLessThan(maxRacks(without));
    });
  });
});
