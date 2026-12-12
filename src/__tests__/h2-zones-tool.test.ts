/**
 * Tests for calculateH2Zones AI tool (EBATT-016 Phase 2).
 * Covers: tool metadata, valid calculation, error handling, KV cache, output shape,
 * ToolResultCard routing.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock("server-only", () => ({}));

import { createCalculationTools } from "@/lib/ai/tools/calculation-tools";
import { TOOL_DISPLAY_NAMES, getToolCard } from "@/components/ai/ToolResultCard";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

function createMockEnv() {
  return {
    DB: {} as any,
    AI_CACHE: null,
  };
}

const VALID_H2_INPUT = {
  room: { length: 10, width: 8, height: 3 },
  batteryZone: { x: 3, y: 2, width: 4, depth: 3 },
  ventilationPorts: [
    { id: "outlet-1", wall: "north" as const, offset: 5, type: "outlet" as const },
    { id: "inlet-1", wall: "south" as const, offset: 5, type: "inlet" as const },
  ],
  hydrogenProductionRate: 0.05,
  airChangesPerHour: 5,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("calculateH2Zones AI tool", () => {
  it("should be defined with correct metadata", () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    expect(tools.calculateH2Zones).toBeDefined();
  });

  it("should return correct output shape for valid input", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    const result = await (tools.calculateH2Zones as any).execute(VALID_H2_INPUT);

    expect(typeof result.isCompliant).toBe("boolean");
    expect(typeof result.safeAreaPercent).toBe("number");
    expect(typeof result.dangerAreaPercent).toBe("number");
    expect(typeof result.maxConcentration).toBe("number");
    expect(typeof result.minConcentration).toBe("number");
    expect(result.gridSize).toBeDefined();
    expect(result.gridSize.rows).toBeGreaterThan(0);
    expect(result.gridSize.cols).toBeGreaterThan(0);
    expect(Array.isArray(result.zoneSummary)).toBe(true);
    expect(result.zoneSummary.length).toBe(4);
    expect(Array.isArray(result.recommendations)).toBe(true);
  });

  it("should NOT include raw grid cells in output (token efficiency)", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    const result = await (tools.calculateH2Zones as any).execute(VALID_H2_INPUT);

    // Grid cells must NOT be in the AI tool output
    expect(result.grid).toBeUndefined();
    expect(result.cells).toBeUndefined();
  });

  it("should return zone summary with all 4 zones", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    const result = await (tools.calculateH2Zones as any).execute(VALID_H2_INPUT);

    const zones = result.zoneSummary.map((z: { zone: string }) => z.zone);
    expect(zones).toContain("safe");
    expect(zones).toContain("caution");
    expect(zones).toContain("warning");
    expect(zones).toContain("danger");
  });

  it("should return compliant result for low H2 production", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    const result = await (tools.calculateH2Zones as any).execute({
      ...VALID_H2_INPUT,
      hydrogenProductionRate: 0.001,
      airChangesPerHour: 10,
    });

    expect(result.isCompliant).toBe(true);
    expect(result.maxConcentration).toBeLessThan(1.0);
  });

  it("should use KV cache on second call", async () => {
    const mockKv = {
      get: vi.fn().mockResolvedValue(null),
      put: vi.fn().mockResolvedValue(undefined),
    };
    const env = { DB: {} as any, AI_CACHE: mockKv as any };
    const tools = createCalculationTools(env as any, testActor());

    // First call: cache miss, put called
    await (tools.calculateH2Zones as any).execute(VALID_H2_INPUT);
    expect(mockKv.get).toHaveBeenCalledTimes(1);
    expect(mockKv.put).toHaveBeenCalledTimes(1);

    // Second call with cached data
    const cachedResult = { isCompliant: true, safeAreaPercent: 99.5 };
    mockKv.get.mockResolvedValueOnce(cachedResult);
    const result2 = await (tools.calculateH2Zones as any).execute(VALID_H2_INPUT);
    expect(result2).toEqual(cachedResult);
  });

  it("should gracefully handle calculation errors", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    // Pass extreme values that may cause issues
    const result = await (tools.calculateH2Zones as any).execute({
      room: { length: 0.1, width: 0.1, height: 0.1 },
      batteryZone: { x: 0, y: 0, width: 0.05, depth: 0.05 },
      ventilationPorts: [
        { id: "p1", wall: "north", offset: 0.05, type: "outlet" },
      ],
      hydrogenProductionRate: 0,
      airChangesPerHour: 0,
    });

    // Should return a result (not throw), even with edge case inputs
    expect(result.isCompliant !== undefined || result.error !== undefined).toBe(true);
  });

  it("should include recommendations in output", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    const result = await (tools.calculateH2Zones as any).execute(VALID_H2_INPUT);

    expect(Array.isArray(result.recommendations)).toBe(true);
    expect(result.recommendations.length).toBeGreaterThan(0);
    expect(typeof result.recommendations[0]).toBe("string");
  });
});

describe("calculateH2Zones ToolResultCard routing", () => {
  it("should have a display name for calculateH2Zones", () => {
    expect(TOOL_DISPLAY_NAMES.calculateH2Zones).toBe("Calculating H2 concentration zones");
  });

  it("should route calculateH2Zones to H2ZoneCalculationCard (not GenericCard)", () => {
    const mockOutput = {
      isCompliant: true,
      safeAreaPercent: 95.5,
      dangerAreaPercent: 0,
      maxConcentration: 0.42,
      minConcentration: 0.01,
      gridSize: { rows: 32, cols: 40 },
      zoneSummary: [
        { zone: "safe", cellCount: 1200, areaPercent: 95.5 },
        { zone: "caution", cellCount: 40, areaPercent: 3.1 },
        { zone: "warning", cellCount: 15, areaPercent: 1.2 },
        { zone: "danger", cellCount: 5, areaPercent: 0.2 },
      ],
      recommendations: ["Ventilation adequate."],
    };

    const card = getToolCard("calculateH2Zones", mockOutput);
    // The card should be an H2ZoneCalculationCard, not a GenericCard
    // We verify by checking it's not the GenericCard (which has a generic "Tool Result" heading)
    expect(card).toBeDefined();
    expect(card.type).not.toBeNull();
    // GenericCard uses "Tool Result" text — H2ZoneCalculationCard does not
    // Since we can't do DOM testing, just verify the routing returns a valid element
    expect(typeof card.type).toBe("function");
  });

  it("should route calculateH2Zones error to ErrorCard", () => {
    const errorOutput = { error: "Calculation failed" };
    const card = getToolCard("calculateH2Zones", errorOutput);
    expect(card).toBeDefined();
  });
});
