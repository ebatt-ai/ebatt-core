/**
 * Tests for advancedBatterySearch AI tool execute function.
 * Validates application context params, temperature notes, and output shape.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeEach } from "vitest";

// EBATT-BUGFIX-1531: battery reads resolve the tenant's catalog_scope; answer it without D1.
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantById: vi.fn(async (id: string) => ({ id, catalogScope: "tenant_plus_global" })),
}));

// Mock server-only
vi.mock("server-only", () => ({}));

// Mock calculation engine (imported transitively)
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));

const mockSearchBatteries = vi.fn();
const mockGetBatteryById = vi.fn();
const mockGetManufacturers = vi.fn();

vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: (...args: unknown[]) => mockSearchBatteries(...args),
  getBatteryById: (...args: unknown[]) => mockGetBatteryById(...args),
  getManufacturers: (...args: unknown[]) => mockGetManufacturers(...args),
}));

const mockSelectBatteries = vi.fn();
vi.mock("@/lib/batteries/selection-engine", async () => {
  const actual = await vi.importActual("@/lib/batteries/selection-engine");
  return {
    ...actual,
    selectBatteries: (...args: unknown[]) => mockSelectBatteries(...args),
  };
});

// Mock cache — passthrough
vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_kv: unknown, _key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
  generateCacheKey: (name: string, params: unknown) => `test:${name}:${JSON.stringify(params)}`,
  getCatalogVersion: async () => 0,
  CACHE_TTL: { BATTERY_SEARCH: 3600, BATTERY_DETAIL: 3600, COMPARE_BATTERIES: 3600, MANUFACTURERS: 86400, CALCULATION: 300 },
}));

// Mock ai tool helper
vi.mock("ai", () => ({
  tool: (t: unknown) => t,
}));

import { createBatteryTools } from "@/lib/ai/tools/battery-tools";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

const mockDB = { prepare: vi.fn() } as unknown as AIEnv["DB"];
const mockEnv: AIEnv = { ANTHROPIC_API_KEY: "test-key", DB: mockDB };

const SAMPLE_BATTERY = {
  id: 1,
  manufacturer: "EverExceed",
  model_name: "EV2-200",
  product_range: "EV Series",
  chemistry: "VRLA" as const,
  nominal_voltage: 2.0,
  cell_count: 1,
  nominal_capacity_ah: 200,
  weight_kg: 15,
  dimensions: { length_mm: 200, width_mm: 150, height_mm: 300 },
  design_life_years: 12,
};

const SAMPLE_RESULT = {
  recommendation: {
    battery: SAMPLE_BATTERY,
    score: {
      composite: 82,
      capacityFit: 95,
      dischargeRateAdequacy: 75,
      weightEfficiency: 60,
    },
    configuration: {
      cellsInSeries: 24,
      stringsInParallel: 1,
      totalUnits: 24,
      totalWeightKg: 360,
      providedCapacityAh: 200,
      capacityMarginPercent: 0,
    },
    reasoning: ["Single string configuration."],
  },
  alternatives: [],
  // EBATT-423 Sprint 1 made `excluded` a REQUIRED field on selectionResultSchema.
  // A mock without it is an invalid engine result, not a supported shape.
  excluded: [],
  metadata: {
    criteriaUsed: {
      requiredCapacityAh: 200,
      systemVoltage: 48,
      chemistry: "VRLA" as const,
      dischargeTimeMinutes: 480,
      maxResults: 5,
    },
    candidatesEvaluated: 15,
    candidatesFiltered: 8,
    candidatesInRange: 8,
    candidatesChecked: 4,
    candidatesQualified: 1,
    candidatesExcluded: 3,
    processingTimeMs: 32,
    voltageConfigurationsConsidered: [2.0, 6.0, 12.0],
  },
};

const toolContext = { toolCallId: "test", messages: [], abortSignal: undefined as any };

describe("advancedBatterySearch tool", () => {
  let tools: ReturnType<typeof createBatteryTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    tools = createBatteryTools(mockEnv, testActor());
  });

  it("should return recommendation with application context", async () => {
    mockSelectBatteries.mockResolvedValue(SAMPLE_RESULT);

    const result = await tools.advancedBatterySearch.execute!(
      { systemVoltage: 48, chemistry: "VRLA", minCapacityAh: 200, backupTimeMinutes: 480, applicationType: "substation", criticality: "critical", maxResults: 5 },
      toolContext,
    );

    expect(result).toHaveProperty("recommendation");
    expect(result).toHaveProperty("applicationContext");
    expect(result).toHaveProperty("metadata");

    const ctx = (result as any).applicationContext;
    expect(ctx.appliedWeights).toBeDefined();
    expect(ctx.appliedWeights.source).toContain("substation");
    expect(ctx.appliedWeights.source).toContain("critical");

    // EBATT-956 §4.6: the advanced tool forwards the four counts through the projection.
    expect((result as any).metadata).toMatchObject({
      candidatesInRange: 8,
      candidatesChecked: 4,
      candidatesQualified: 1,
      candidatesExcluded: 3,
    });
  });

  it("should return default weight profile when no application type", async () => {
    mockSelectBatteries.mockResolvedValue(SAMPLE_RESULT);

    const result = await tools.advancedBatterySearch.execute!(
      { systemVoltage: 48, chemistry: "VRLA", minCapacityAh: 200, backupTimeMinutes: 480, maxResults: 5 },
      toolContext,
    );

    const ctx = (result as any).applicationContext;
    expect(ctx.appliedWeights.source).toBe("default");
  });

  it("should pass application context params to selectBatteries", async () => {
    mockSelectBatteries.mockResolvedValue(SAMPLE_RESULT);

    await tools.advancedBatterySearch.execute!(
      {
        systemVoltage: 125,
        chemistry: "LiFePO4",
        applicationType: "telecom",
        criticality: "essential",
        temperatureMin: -10,
        temperatureMax: 45,
        minCapacityAh: 300,
        backupTimeMinutes: 240,
        peakCurrentA: 100,
        maxResults: 3,
      },
      toolContext,
    );

    expect(mockSelectBatteries).toHaveBeenCalledWith(
      mockDB,
      EBATT_VISIBILITY,
      expect.objectContaining({
        systemVoltage: 125,
        chemistry: "LiFePO4",
        applicationType: "telecom",
        criticality: "essential",
        temperatureMin: -10,
        temperatureMax: 45,
        requiredCapacityAh: 300,
        dischargeTimeMinutes: 240,
        peakCurrentA: 100,
        maxResults: 3,
      }),
    );
  });

  it("should refuse when chemistry, capacity or backup time is absent", async () => {
    const result = await tools.advancedBatterySearch.execute!(
      { systemVoltage: 48, maxResults: 5 },
      toolContext,
    );

    expect((result as any).needsInput).toBe(true);
    expect((result as any).missing).toContain("chemistry");
    expect(result).not.toHaveProperty("recommendation");
    expect(mockSelectBatteries).not.toHaveBeenCalled();
  });

  it("should generate cold temperature note", async () => {
    mockSelectBatteries.mockResolvedValue(SAMPLE_RESULT);

    const result = await tools.advancedBatterySearch.execute!(
      { systemVoltage: 48, chemistry: "VRLA", minCapacityAh: 200, backupTimeMinutes: 480, temperatureMin: -20, maxResults: 5 },
      toolContext,
    );

    const notes = (result as any).applicationContext.temperatureNotes;
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("-20°C");
    expect(notes[0]).toContain("Cold");
  });

  it("should generate hot temperature note", async () => {
    mockSelectBatteries.mockResolvedValue(SAMPLE_RESULT);

    const result = await tools.advancedBatterySearch.execute!(
      { systemVoltage: 48, chemistry: "VRLA", minCapacityAh: 200, backupTimeMinutes: 480, temperatureMax: 50, maxResults: 5 },
      toolContext,
    );

    const notes = (result as any).applicationContext.temperatureNotes;
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("50°C");
    expect(notes[0]).toContain("High temperature");
  });

  it("should generate both temperature notes for extreme range", async () => {
    mockSelectBatteries.mockResolvedValue(SAMPLE_RESULT);

    const result = await tools.advancedBatterySearch.execute!(
      { systemVoltage: 48, chemistry: "VRLA", minCapacityAh: 200, backupTimeMinutes: 480, temperatureMin: -30, temperatureMax: 50, maxResults: 5 },
      toolContext,
    );

    const notes = (result as any).applicationContext.temperatureNotes;
    expect(notes).toHaveLength(2);
  });

  it("should not generate temperature notes for normal range", async () => {
    mockSelectBatteries.mockResolvedValue(SAMPLE_RESULT);

    const result = await tools.advancedBatterySearch.execute!(
      { systemVoltage: 48, chemistry: "VRLA", minCapacityAh: 200, backupTimeMinutes: 480, temperatureMin: 5, temperatureMax: 35, maxResults: 5 },
      toolContext,
    );

    const notes = (result as any).applicationContext.temperatureNotes;
    expect(notes).toHaveLength(0);
  });

  it("should return minimal battery summaries (6 fields)", async () => {
    mockSelectBatteries.mockResolvedValue(SAMPLE_RESULT);

    const result = await tools.advancedBatterySearch.execute!(
      { systemVoltage: 48, chemistry: "VRLA", minCapacityAh: 200, backupTimeMinutes: 480, maxResults: 5 },
      toolContext,
    );

    const rec = (result as any).recommendation;
    expect(rec.battery).toHaveProperty("id");
    expect(rec.battery).toHaveProperty("model_name");
    expect(rec.battery).toHaveProperty("chemistry");
    expect(rec.battery).toHaveProperty("nominal_voltage");
    expect(rec.battery).toHaveProperty("nominal_capacity_ah");
    expect(rec.battery).toHaveProperty("manufacturer");
    // Should NOT have full BatteryRow fields
    expect(rec.battery).not.toHaveProperty("dimensions");
    expect(rec.battery).not.toHaveProperty("weight_kg");
    expect(rec.battery).not.toHaveProperty("design_life_years");
  });

  it("should handle null recommendation", async () => {
    const noMatchResult = {
      ...SAMPLE_RESULT,
      recommendation: null,
      alternatives: [],
    };
    mockSelectBatteries.mockResolvedValue(noMatchResult);

    const result = await tools.advancedBatterySearch.execute!(
      { systemVoltage: 48, chemistry: "VRLA", minCapacityAh: 200, backupTimeMinutes: 480, maxResults: 5 },
      toolContext,
    );

    expect((result as any).recommendation).toBeNull();
  });

  it("should return error on DB failure", async () => {
    mockSelectBatteries.mockRejectedValue(new Error("D1 connection failed"));

    const result = await tools.advancedBatterySearch.execute!(
      { systemVoltage: 48, chemistry: "VRLA", minCapacityAh: 200, backupTimeMinutes: 480, maxResults: 5 },
      toolContext,
    );

    expect(result).toHaveProperty("error", "D1 connection failed");
  });

  it("should forward dataQuality through the projection when present (EBATT-976)", async () => {
    const flag = { code: "catalogue_rate_exceeds_rated_capacity", detail: "Implies 756.0 Ah from a 350 Ah battery." };
    mockSelectBatteries.mockResolvedValue({
      ...SAMPLE_RESULT,
      recommendation: { ...SAMPLE_RESULT.recommendation, dataQuality: flag },
    });

    const result = await tools.advancedBatterySearch.execute!(
      { systemVoltage: 48, chemistry: "VRLA", minCapacityAh: 200, backupTimeMinutes: 480, maxResults: 5 },
      toolContext,
    );

    expect((result as any).recommendation.dataQuality).toEqual(flag);
  });

  it("should omit dataQuality when the engine result carries none (EBATT-976)", async () => {
    mockSelectBatteries.mockResolvedValue(SAMPLE_RESULT);

    const result = await tools.advancedBatterySearch.execute!(
      { systemVoltage: 48, chemistry: "VRLA", minCapacityAh: 200, backupTimeMinutes: 480, maxResults: 5 },
      toolContext,
    );

    expect((result as any).recommendation).not.toHaveProperty("dataQuality");
  });
});
