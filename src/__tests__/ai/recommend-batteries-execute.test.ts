/**
 * Tests for recommendBatteries AI tool execute function.
 * Fills Sprint 1 gap (Reviewer MEDIUM).
 * Follows pattern from battery-tools.test.ts.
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
vi.mock("@/lib/batteries/selection-engine", () => ({
  selectBatteries: (...args: unknown[]) => mockSelectBatteries(...args),
}));

// Mock cache — passthrough (fetcher always called)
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

const SAMPLE_SELECTION_RESULT = {
  recommendation: {
    battery: SAMPLE_BATTERY,
    score: { composite: 82, capacityFit: 90, dischargeRateAdequacy: 75, weightEfficiency: 80 },
    configuration: { cellsInSeries: 24, stringsInParallel: 1, totalUnits: 24, totalWeightKg: 360, providedCapacityAh: 200, capacityMarginPercent: 15.2 },
    reasoning: ["Best capacity fit for 48V system"],
  },
  alternatives: [],
  // EBATT-423 Sprint 1 made `excluded` a REQUIRED field on selectionResultSchema.
  // A mock without it is an invalid engine result, not a supported shape.
  excluded: [],
  metadata: {
    criteriaUsed: { requiredCapacityAh: 174, systemVoltage: 48, chemistry: "VRLA", dischargeTimeMinutes: 60, maxResults: 5 },
    candidatesEvaluated: 50,
    candidatesFiltered: 12,
    candidatesInRange: 12,
    candidatesChecked: 2,
    candidatesQualified: 1,
    candidatesExcluded: 1,
    processingTimeMs: 45,
    voltageConfigurationsConsidered: [2.0],
  },
};

describe("recommendBatteries tool execute", () => {
  let tools: ReturnType<typeof createBatteryTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    tools = createBatteryTools(mockEnv, testActor());
  });

  it("should return recommendation with token-efficient battery summary", async () => {
    mockSelectBatteries.mockResolvedValue(SAMPLE_SELECTION_RESULT);

    const result = await tools.recommendBatteries.execute!(
      { requiredCapacityAh: 174, systemVoltage: 48, chemistry: "VRLA", dischargeTimeMinutes: 60, maxResults: 5 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    const output = result as Record<string, unknown>;
    expect(output).toHaveProperty("recommendation");
    expect(output).toHaveProperty("alternatives");
    expect(output).toHaveProperty("metadata");

    // Verify token-efficient summary (6 fields, not full BatteryRow)
    const rec = output.recommendation as Record<string, unknown>;
    const battery = rec.battery as Record<string, unknown>;
    expect(battery).toHaveProperty("id", 1);
    expect(battery).toHaveProperty("model_name", "EV2-200");
    expect(battery).toHaveProperty("chemistry", "VRLA");
    expect(battery).toHaveProperty("nominal_voltage", 2.0);
    expect(battery).toHaveProperty("nominal_capacity_ah", 200);
    expect(battery).toHaveProperty("manufacturer", "EverExceed");
    // Should NOT have full BatteryRow fields
    expect(battery).not.toHaveProperty("product_range");
    expect(battery).not.toHaveProperty("dimensions");
    expect(battery).not.toHaveProperty("weight_kg");
    expect(battery).not.toHaveProperty("design_life_years");

    // Verify score and configuration are preserved
    expect(rec).toHaveProperty("score");
    expect(rec).toHaveProperty("configuration");
    expect(rec).toHaveProperty("reasoning");

    // EBATT-956 §4.6: the projected metadata carries the four counts.
    const metadata = output.metadata as Record<string, unknown>;
    expect(metadata).toMatchObject({
      candidatesInRange: 12,
      candidatesChecked: 2,
      candidatesQualified: 1,
      candidatesExcluded: 1,
    });
    expect(metadata.processingTimeMs).toBe(45);
  });

  it("should return null recommendation when no matches found", async () => {
    mockSelectBatteries.mockResolvedValue({
      recommendation: null,
      alternatives: [],
      excluded: [],
      metadata: {
        criteriaUsed: { requiredCapacityAh: 10000, systemVoltage: 48, chemistry: "VRLA", dischargeTimeMinutes: 60, maxResults: 5 },
        candidatesEvaluated: 50,
        candidatesFiltered: 0,
        processingTimeMs: 12,
        voltageConfigurationsConsidered: [2.0],
      },
    });

    const result = await tools.recommendBatteries.execute!(
      { requiredCapacityAh: 10000, systemVoltage: 48, chemistry: "VRLA", dischargeTimeMinutes: 60, maxResults: 5 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    const output = result as Record<string, unknown>;
    expect(output.recommendation).toBeNull();
    expect(output.alternatives).toEqual([]);
    expect((output.metadata as Record<string, unknown>).candidatesFiltered).toBe(0);
  });

  it("should pass params to selectBatteries", async () => {
    mockSelectBatteries.mockResolvedValue({
      recommendation: null,
      alternatives: [],
      excluded: [],
      metadata: {
        criteriaUsed: {},
        candidatesEvaluated: 0,
        candidatesFiltered: 0,
        processingTimeMs: 0,
        voltageConfigurationsConsidered: [],
      },
    });

    await tools.recommendBatteries.execute!(
      { requiredCapacityAh: 200, systemVoltage: 48, chemistry: "LiFePO4", dischargeTimeMinutes: 120, peakCurrentA: 50, continuousCurrentA: 12, peakDurationMinutes: 1, maxResults: 3 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(mockSelectBatteries).toHaveBeenCalledWith(
      mockDB,
      EBATT_VISIBILITY,
      expect.objectContaining({
        requiredCapacityAh: 200,
        systemVoltage: 48,
        chemistry: "LiFePO4",
        dischargeTimeMinutes: 120,
        peakCurrentA: 50,
        continuousCurrentA: 12,
        peakDurationMinutes: 1,
        maxResults: 3,
      }),
    );
  });

  it("should return error object on selection engine failure", async () => {
    mockSelectBatteries.mockRejectedValue(new Error("D1 query failed"));

    const result = await tools.recommendBatteries.execute!(
      { requiredCapacityAh: 174, systemVoltage: 48, chemistry: "VRLA", dischargeTimeMinutes: 60, maxResults: 5 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(result).toHaveProperty("error", "D1 query failed");
  });

  it("should include alternatives when present", async () => {
    const altBattery = { ...SAMPLE_BATTERY, id: 2, model_name: "EV2-300", nominal_capacity_ah: 300 };
    const resultWithAlts = {
      ...SAMPLE_SELECTION_RESULT,
      alternatives: [{
        battery: altBattery,
        score: { composite: 74, capacityFit: 80, dischargeRateAdequacy: 70, weightEfficiency: 65 },
        configuration: { cellsInSeries: 24, stringsInParallel: 1, totalUnits: 24, totalWeightKg: 480, providedCapacityAh: 300, capacityMarginPercent: 72.4 },
        reasoning: ["Higher capacity with more margin"],
      }],
    };
    mockSelectBatteries.mockResolvedValue(resultWithAlts);

    const result = await tools.recommendBatteries.execute!(
      { requiredCapacityAh: 174, systemVoltage: 48, chemistry: "VRLA", dischargeTimeMinutes: 60, maxResults: 5 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    const output = result as Record<string, unknown>;
    const alts = output.alternatives as unknown[];
    expect(alts).toHaveLength(1);
    const altResult = alts[0] as Record<string, unknown>;
    const altBatteryResult = altResult.battery as Record<string, unknown>;
    expect(altBatteryResult.model_name).toBe("EV2-300");
    // Token-efficient: no full BatteryRow fields
    expect(altBatteryResult).not.toHaveProperty("product_range");
  });

  it("should forward dataQuality on the recommendation and alternatives (EBATT-976)", async () => {
    const flag = { code: "catalogue_rate_exceeds_rated_capacity", detail: "Implies 756.0 Ah from a 350 Ah battery." };
    const altBattery = { ...SAMPLE_BATTERY, id: 2, model_name: "EV2-300" };
    mockSelectBatteries.mockResolvedValue({
      ...SAMPLE_SELECTION_RESULT,
      recommendation: { ...SAMPLE_SELECTION_RESULT.recommendation, dataQuality: flag },
      alternatives: [{
        battery: altBattery,
        score: { composite: 74, capacityFit: 80, dischargeRateAdequacy: 70, weightEfficiency: 65 },
        configuration: { cellsInSeries: 24, stringsInParallel: 1, totalUnits: 24, totalWeightKg: 480, providedCapacityAh: 300, capacityMarginPercent: 72.4 },
        reasoning: ["Higher capacity with more margin"],
        dataQuality: flag,
      }],
    });

    const result = await tools.recommendBatteries.execute!(
      { requiredCapacityAh: 174, systemVoltage: 48, chemistry: "VRLA", dischargeTimeMinutes: 60, maxResults: 5 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    const output = result as Record<string, unknown>;
    expect((output.recommendation as Record<string, unknown>).dataQuality).toEqual(flag);
    const alts = output.alternatives as Record<string, unknown>[];
    expect(alts[0].dataQuality).toEqual(flag);
  });

  it("should omit dataQuality when the engine result carries none (EBATT-976)", async () => {
    mockSelectBatteries.mockResolvedValue(SAMPLE_SELECTION_RESULT);

    const result = await tools.recommendBatteries.execute!(
      { requiredCapacityAh: 174, systemVoltage: 48, chemistry: "VRLA", dischargeTimeMinutes: 60, maxResults: 5 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    const output = result as Record<string, unknown>;
    expect(output.recommendation).not.toHaveProperty("dataQuality");
  });
});
