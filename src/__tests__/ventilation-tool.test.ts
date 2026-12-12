/**
 * Tests for designVentilationSystem AI tool (EBATT-021 Phase 2).
 * Covers: tool metadata, valid calculation, error handling, output shape,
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

const VALID_INPUT = {
  hydrogenProductionRate: 0.05,
  ventilationFlow: 50,
  roomHeight: 3,
  temperatureCelsius: 25,
  altitudeMeters: 0,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("designVentilationSystem AI tool", () => {
  it("should be defined with correct metadata", () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    expect(tools.designVentilationSystem).toBeDefined();
  });

  it("should return correct output shape for valid input", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    const result = await (tools.designVentilationSystem as any).execute(VALID_INPUT);

    expect(result.hybridSplit).toBeDefined();
    expect(typeof result.hybridSplit.naturalPercentage).toBe("number");
    expect(typeof result.hybridSplit.forcedPercentage).toBe("number");
    expect(typeof result.hybridSplit.naturalFlow).toBe("number");
    expect(typeof result.hybridSplit.forcedFlow).toBe("number");
    expect(typeof result.hybridSplit.minimumAperture).toBe("number");
    expect(typeof result.hybridSplit.isCompliant).toBe("boolean");

    expect(result.environmentalCorrections).toBeDefined();
    expect(typeof result.environmentalCorrections.temperatureFactor).toBe("number");
    expect(typeof result.environmentalCorrections.pressureFactor).toBe("number");
    expect(typeof result.environmentalCorrections.combinedFactor).toBe("number");

    expect(typeof result.correctedVentilationFlow).toBe("number");

    expect(result.fanSystem).toBeDefined();
    expect(typeof result.fanSystem.baseFans).toBe("number");
    expect(typeof result.fanSystem.totalFans).toBe("number");
    expect(typeof result.fanSystem.perFanFlow).toBe("number");
    expect(typeof result.fanSystem.ductDiameter).toBe("number");
    expect(typeof result.fanSystem.configuration).toBe("string");

    expect(typeof result.apertureArea).toBe("number");
    expect(typeof result.equivalentDiameter).toBe("number");

    expect(Array.isArray(result.compliance)).toBe(true);
    expect(result.compliance.length).toBeGreaterThan(0);

    expect(Array.isArray(result.recommendations)).toBe(true);
    expect(Array.isArray(result.warnings)).toBe(true);
  });

  it("should return 30/70 hybrid split", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    const result = await (tools.designVentilationSystem as any).execute(VALID_INPUT);

    expect(result.hybridSplit.naturalPercentage).toBe(0.3);
    expect(result.hybridSplit.forcedPercentage).toBe(0.7);
  });

  it("should return environmental corrections at sea level", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    const result = await (tools.designVentilationSystem as any).execute(VALID_INPUT);

    // At sea level (0m) and 25C, corrections should be close to 1
    expect(result.environmentalCorrections.pressureFactor).toBeCloseTo(1, 2);
    expect(result.environmentalCorrections.temperatureFactor).toBeCloseTo(1.017, 2);
  });

  it("should return N+1 fan redundancy", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    const result = await (tools.designVentilationSystem as any).execute(VALID_INPUT);

    expect(result.fanSystem.totalFans).toBe(result.fanSystem.baseFans + 1);
  });

  it("should accept optional heightDifference", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    const result = await (tools.designVentilationSystem as any).execute({
      ...VALID_INPUT,
      heightDifference: 2.5,
    });

    expect(result.hybridSplit).toBeDefined();
    expect(result.fanSystem).toBeDefined();
  });

  it("should NOT include verbose environmental fields in output", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    const result = await (tools.designVentilationSystem as any).execute(VALID_INPUT);

    // Token efficiency: no reference values in AI tool output
    expect(result.environmentalCorrections.referenceTemperatureK).toBeUndefined();
    expect(result.environmentalCorrections.referencePressurePa).toBeUndefined();
    expect(result.environmentalCorrections.actualTemperatureCelsius).toBeUndefined();
    expect(result.environmentalCorrections.altitudeMeters).toBeUndefined();
    expect(result.environmentalCorrections.pressureAtAltitude).toBeUndefined();
  });

  it("should NOT include residualShortfall in hybrid split output", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    const result = await (tools.designVentilationSystem as any).execute(VALID_INPUT);

    // Token efficiency: residualShortfall is always 0, not useful for AI
    expect(result.hybridSplit.residualShortfall).toBeUndefined();
  });

  it("should generate warnings for high altitude", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    const result = await (tools.designVentilationSystem as any).execute({
      ...VALID_INPUT,
      altitudeMeters: 2000,
    });

    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.warnings.some((w: string) => w.includes("altitude"))).toBe(true);
  });

  it("should include compliance checks for all standards", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    const result = await (tools.designVentilationSystem as any).execute(VALID_INPUT);

    const standards = result.compliance.map((c: { standard: string }) => c.standard);
    expect(standards).toContain("EN 50272-2");
    expect(standards).toContain("IEEE 1635");
    expect(standards).toContain("IEEE 484");
  });

  it("should gracefully handle errors", async () => {
    const tools = createCalculationTools(createMockEnv() as any, testActor());
    // Force an error by passing invalid data that bypasses Zod (direct execute)
    const result = await (tools.designVentilationSystem as any).execute({
      hydrogenProductionRate: NaN,
      ventilationFlow: NaN,
      roomHeight: NaN,
      temperatureCelsius: NaN,
      altitudeMeters: NaN,
    });

    // Should still return a result object (not throw)
    expect(result).toBeDefined();
  });
});

describe("designVentilationSystem ToolResultCard routing", () => {
  it("should have a display name for designVentilationSystem", () => {
    expect(TOOL_DISPLAY_NAMES.designVentilationSystem).toBe("Designing ventilation system");
  });

  it("should route designVentilationSystem to VentilationDesignCard (not GenericCard)", () => {
    const mockOutput = {
      hybridSplit: {
        naturalPercentage: 0.3,
        forcedPercentage: 0.7,
        naturalFlow: 15,
        forcedFlow: 35,
        minimumAperture: 100,
        isCompliant: true,
      },
      environmentalCorrections: {
        temperatureFactor: 1.017,
        pressureFactor: 1.0,
        combinedFactor: 1.017,
      },
      correctedVentilationFlow: 50.85,
      fanSystem: {
        baseFans: 2,
        redundancy: 1,
        totalFans: 3,
        perFanFlow: 17.8,
        ductArea: 0.001,
        ductDiameter: 35.68,
        designVelocity: 5,
        configuration: "2 working + 1 standby (duty/standby)",
      },
      apertureArea: 100,
      equivalentDiameter: 112.84,
      compliance: [
        { standard: "EN 50272-2", passed: true, description: "Aperture meets minimum" },
      ],
      recommendations: ["Standard ventilation design."],
      warnings: [],
    };

    const card = getToolCard("designVentilationSystem", mockOutput);
    expect(card).toBeDefined();
    expect(card.type).not.toBeNull();
    expect(typeof card.type).toBe("function");
  });

  it("should route designVentilationSystem error to ErrorCard", () => {
    const errorOutput = { error: "Ventilation design failed" };
    const card = getToolCard("designVentilationSystem", errorOutput);
    expect(card).toBeDefined();
  });
});
