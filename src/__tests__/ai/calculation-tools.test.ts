/**
 * Tests for AI calculation tool definitions.
 * Tests Zod schema validation and execute functions with mocked engine.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// EBATT-BUGFIX-1531: battery reads resolve the tenant's catalog_scope; answer it without D1.
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantById: vi.fn(async (id: string) => ({ id, catalogScope: "tenant_plus_global" })),
}));

// Mock server-only
vi.mock("server-only", () => ({}));

const mockCalculate = vi.fn();
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: (...args: unknown[]) => mockCalculate(...args),
}));

const mockGetBatteryById = vi.fn();
vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: vi.fn(),
  getBatteryById: (...args: unknown[]) => mockGetBatteryById(...args),
  getManufacturers: vi.fn(),
}));

// Mock cache — passthrough (fetcher always called). The cache-key spy is
// hoisted so the cache-key separation test can inspect exactly what each call
// stringified.
const { mockGenerateCacheKey } = vi.hoisted(() => ({
  mockGenerateCacheKey: vi.fn(
    (name: string, params: unknown) => `test:${name}:${JSON.stringify(params)}`,
  ),
}));
vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_kv: unknown, _key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
  generateCacheKey: mockGenerateCacheKey,
  CACHE_TTL: { CALCULATION: 300, DISCHARGE_RATE: 3600 },
}));

// Mock ai tool helper
vi.mock("ai", () => ({
  tool: (t: unknown) => t,
}));

import { createCalculationTools } from "@/lib/ai/tools/calculation-tools";
import { NicadSizingInputError } from "@/lib/calculations/shared/nicad-method";
import { projectStepsToCalculatorLoads } from "@/lib/project-context/calculator-hydrate";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

const mockDB = { prepare: vi.fn() } as unknown as AIEnv["DB"];
const mockEnv: AIEnv = { ANTHROPIC_API_KEY: "test-key", DB: mockDB };

/**
 * Scalar duty-cycle inputs as the IEEE 485 input template collects them
 * (EBATT-396 Sprint 2). The tool no longer accepts a model-authored `loads[]`;
 * it builds the duty cycle server-side from these.
 */
const SAMPLE_INPUT = {
  totalLoadWatts: 4800,
  autonomyMinutes: 60,
  systemVoltage: 48,
  batteryType: "vrla",
  loadType: "dc" as const,
  temperature: 25,
  designMargin: 1.15,
};

/** T1's flattened Appendix A profile, 0–1 / 1–479 / 479–480 min. */
const T1_PROFILE_STEPS = [
  { durationMinutes: 1, loadKw: 7.9002, label: "0–1 min" },
  { durationMinutes: 478, loadKw: 2.5002, label: "1–479 min" },
  { durationMinutes: 1, loadKw: 13.3002, label: "479–480 min" },
];

const SAMPLE_RESULT = {  uncorrectedCellSize: 150,
  temperatureFactor: 1.0,
  designMargin: 1.15,
  agingFactor: 1.25,
  requiredCellCapacity: 216,
  cellsInSeries: 24,
  stringCapacity: 216,
  energyCapacity: 10.4,
  periods: [],
  worstCasePeriod: 1,
  maxCumulativeCellSize: 150,
  warnings: [],
  complianceNotes: ["Sized per IEEE Std 485-2020"],
  peakCurrent: 100,
  avgCurrent: 100,
  peakToAverageRatio: 1.0,
  totalDurationHours: 1.0,
  worstCaseKt: 1.0,
  effectiveEfficiency: 0.95,
  tempMarginAdjustment: 1.0,
};

describe("createCalculationTools", () => {
  let tools: ReturnType<typeof createCalculationTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    tools = createCalculationTools(mockEnv, testActor());
  });

  it("should create 4 tool definitions", () => {
    expect(Object.keys(tools)).toHaveLength(4);
    expect(tools.calculateIEEE485).toBeDefined();
    expect(tools.getDischargeRate).toBeDefined();
    expect(tools.calculateH2Zones).toBeDefined();
    expect(tools.designVentilationSystem).toBeDefined();
  });

  it("should have descriptions on all tools", () => {
    for (const [name, t] of Object.entries(tools)) {
      expect((t as any).description, `${name} missing description`).toBeTruthy();
    }
  });
});

describe("calculateIEEE485 tool", () => {
  let tools: ReturnType<typeof createCalculationTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    tools = createCalculationTools(mockEnv, testActor());
  });

  it("should return minimal calculation result", async () => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    const result = await tools.calculateIEEE485.execute!(
      { ...SAMPLE_INPUT },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(result).toHaveProperty("requiredCapacityAh", 216);
    expect(result).toHaveProperty("cellsInSeries", 24);
    expect(result).toHaveProperty("energyCapacityKwh", 10.4);
    expect(result).toHaveProperty("temperatureFactor", 1.0);
    expect(result).toHaveProperty("warnings");
    expect(result).toHaveProperty("complianceNotes");
    // EBATT-BUGFIX-3044 non-lithium control: a mocked result with no
    // `lithiumSizing` block projects to null, so the card keeps the IEEE labels.
    expect(result).toHaveProperty("lithiumSizing", null);

    // Should NOT include full periods array (token minimization)
    expect(result).not.toHaveProperty("periods");
    expect(result).not.toHaveProperty("uncorrectedCellSize");
  });

  it("should pass a server-built duty cycle to calculateIEEE485BatterySize", async () => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    await tools.calculateIEEE485.execute!(
      {
        totalLoadWatts: 5500,
        autonomyMinutes: 60,
        systemVoltage: 110,
        batteryType: "lithium",
        momentaryLoadWatts: 22000,
        momentaryDurationSeconds: 60,
        loadType: "dc",
        temperature: 10,
        designMargin: 1.2,
      },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    // The engine must receive the CONSTRUCTED array — continuous across the full
    // autonomy, momentary at the END of the discharge (#502), never at t=0.
    expect(mockCalculate).toHaveBeenCalledWith(
      [
        {
          id: 1,
          type: "dc",
          power: 5.5,
          current: 50,
          startTime: 0,
          endTime: 60,
          duration: 60,
          powerFactor: 1,
          inverterEfficiency: 1,
          description: "Continuous load (full autonomy)",
        },
        {
          id: 2,
          type: "dc",
          power: 22,
          current: 200,
          startTime: 59,
          endTime: 60,
          duration: 1,
          powerFactor: 1,
          inverterEfficiency: 1,
          description: "Momentary load (60s at end of duty cycle; no start minute given)",
        },
      ],
      "lithium",
      10,
      1.2,
      110,
      // #638: 6th arg is the optional aging-factor override; undefined here
      // because this case supplies none, which selects the chemistry default.
      undefined,
      // EBATT-914: 7th–10th are voltageInputs, constructionClass,
      // constructionClassBasis and datasheetCurve; the 11th is the lithium query.
      undefined,
      undefined,
      undefined,
      undefined,
      { designMarginSource: "entered" },
    );
  });

  it("should resolve 1.10 and source 'default' for lithium with no margin", async () => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    await tools.calculateIEEE485.execute!(
      { ...SAMPLE_INPUT, batteryType: "lithium", designMargin: undefined },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    const call = mockCalculate.mock.calls[0];
    expect(call[3]).toBe(1.1);
    expect(call[10]).toEqual({ designMarginSource: "default" });
    expect(call).toHaveLength(11);
  });

  it("should pass an entered lithium margin through with source 'entered'", async () => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    await tools.calculateIEEE485.execute!(
      { ...SAMPLE_INPUT, batteryType: "lithium", designMargin: 1.15 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    const call = mockCalculate.mock.calls[0];
    expect(call[3]).toBe(1.15);
    expect(call[10]).toEqual({ designMarginSource: "entered" });
  });

  it("should reject a lithium object on VRLA without calling the engine", async () => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    const result = await tools.calculateIEEE485.execute!(
      { ...SAMPLE_INPUT, batteryType: "vrla", lithium: { cellsInSeries: 36 } },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect((result as any).error).toContain("Lithium sizing options are only valid");
    expect(mockCalculate).not.toHaveBeenCalled();
  });

  it("should reject lithium below the minimum discharge temperature without calling the engine", async () => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    const result = await tools.calculateIEEE485.execute!(
      { ...SAMPLE_INPUT, batteryType: "lithium", temperature: -25 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect((result as any).error).toContain("below the lithium minimum discharge temperature");
    expect(mockCalculate).not.toHaveBeenCalled();
  });

  it("should return error when engine returns null", async () => {
    mockCalculate.mockReturnValue(null);

    const result = await tools.calculateIEEE485.execute!(
      { ...SAMPLE_INPUT },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(result).toHaveProperty("error");
    expect((result as any).error).toContain("no result");
  });

  it("should return error on engine exception", async () => {
    mockCalculate.mockImplementation(() => { throw new Error("Invalid battery type"); });

    const result = await tools.calculateIEEE485.execute!(
      { ...SAMPLE_INPUT },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(result).toHaveProperty("error", "Invalid battery type");
  });

  it("should surface a NicadSizingInputError and pass no plate type", async () => {
    // EBATT-964 Sprint 5: the AI tool has no battery row, so it passes no plate
    // type (the engine's "unknown" default) and the refusal reaches the caller
    // as a message, never a swallowed failure.
    mockCalculate.mockImplementation(() => {
      throw new NicadSizingInputError("sintered plate test message");
    });

    const result = await tools.calculateIEEE485.execute!(
      { ...SAMPLE_INPUT, batteryType: "NiCd" },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(result).toHaveProperty("error", "sintered plate test message");
    expect(mockCalculate.mock.calls[0][11]).toBeUndefined();
  });

  it.each([
    ["LiFePO4", "lithium"],
    ["NiCd", "nicad"],
    ["VRLA", "vrla"],
    ["Nickel-Cadmium", "nicad"],
  ])("should normalize template chemistry label %s to %s", async (label, expected) => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    await tools.calculateIEEE485.execute!(
      { ...SAMPLE_INPUT, batteryType: label },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(mockCalculate).toHaveBeenCalledTimes(1);
    expect(mockCalculate.mock.calls[0][1]).toBe(expected);
  });

  it("should reject an unknown chemistry without calling the engine", async () => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    const result = await tools.calculateIEEE485.execute!(
      { ...SAMPLE_INPUT, batteryType: "unobtanium" },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect((result as any).error).toContain("unobtanium");
    expect(mockCalculate).not.toHaveBeenCalled();
  });

  it("should reject a non-positive autonomy without calling the engine", async () => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    const result = await tools.calculateIEEE485.execute!(
      { ...SAMPLE_INPUT, autonomyMinutes: 0 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect((result as any).error).toContain("autonomyMinutes is required");
    expect(mockCalculate).not.toHaveBeenCalled();
  });

  it("should echo the constructed duty cycle with the momentary load at the end", async () => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    const result = (await tools.calculateIEEE485.execute!(
      {
        ...SAMPLE_INPUT,
        autonomyMinutes: 480,
        momentaryLoadWatts: 25000,
        momentaryDurationSeconds: 60,
      },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    )) as any;

    expect(result.dutyCycle).toHaveLength(2);
    expect(result.dutyCycle[0]).toMatchObject({ startTime: 0, endTime: 480 });
    // The momentary step ends WITH the discharge and does not start at t=0.
    expect(result.dutyCycle[1].endTime).toBe(480);
    expect(result.dutyCycle[1].startTime).toBeGreaterThan(0);
    expect(result.loadSource).toBe("scalar");
    // A scalar-only call carries no momentaryEvents key.
    expect(result).not.toHaveProperty("momentaryEvents");
  });

  it("should place each momentary event at its own minute in the engine input", async () => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    await tools.calculateIEEE485.execute!(
      {
        ...SAMPLE_INPUT,
        autonomyMinutes: 480,
        momentaryEvents: [
          { label: "trip", amps: 50, startMinute: 0, durationSeconds: 60 },
          { label: "close", amps: 100, startMinute: 479, durationSeconds: 60 },
        ],
      },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    const loads = mockCalculate.mock.calls[0][0] as Array<{
      startTime: number;
      endTime: number;
    }>;
    expect(loads).toHaveLength(3);
    expect(loads[1]).toMatchObject({ startTime: 0, endTime: 1 });
    expect(loads[2]).toMatchObject({ startTime: 479, endTime: 480 });
  });

  it("should size from the saved profile and report loadSource profile", async () => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    const result = (await tools.calculateIEEE485.execute!(
      {
        ...SAMPLE_INPUT,
        totalLoadWatts: undefined,
        loadProfileSteps: T1_PROFILE_STEPS,
      },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    )) as any;

    expect(mockCalculate.mock.calls[0][0]).toEqual(
      projectStepsToCalculatorLoads([...T1_PROFILE_STEPS], SAMPLE_INPUT.systemVoltage),
    );
    expect(result.loadSource).toBe("profile");
  });

  it("should require totalLoadWatts when neither a profile nor a scalar is supplied", async () => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    const result = await tools.calculateIEEE485.execute!(
      { ...SAMPLE_INPUT, totalLoadWatts: undefined },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect((result as any).error).toContain(
      "totalLoadWatts is required when no saved load profile is supplied",
    );
    expect(mockCalculate).not.toHaveBeenCalled();
  });

  it("should echo the stated events with amps resolved for display", async () => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    const result = (await tools.calculateIEEE485.execute!(
      {
        ...SAMPLE_INPUT,
        autonomyMinutes: 480,
        momentaryEvents: [
          { label: "trip", watts: 2400, startMinute: 0, durationSeconds: 60 },
          { label: "close", amps: 100, startMinute: 479, durationSeconds: 60 },
        ],
      },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    )) as any;

    expect(result.momentaryEvents).toEqual([
      { label: "trip", amps: 50, startMinute: 0, durationSeconds: 60 },
      { label: "close", amps: 100, startMinute: 479, durationSeconds: 60 },
    ]);
  });

  it("should include the new fields in the cache key", async () => {
    mockCalculate.mockReturnValue(SAMPLE_RESULT);

    await tools.calculateIEEE485.execute!(
      {
        ...SAMPLE_INPUT,
        momentaryEvents: [
          { label: "trip", amps: 50, startMinute: 0, durationSeconds: 60 },
        ],
      },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );
    await tools.calculateIEEE485.execute!(
      {
        ...SAMPLE_INPUT,
        momentaryEvents: [
          { label: "close", amps: 100, startMinute: 479, durationSeconds: 60 },
        ],
      },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    const keys = mockGenerateCacheKey.mock.calls.map(([, params]) =>
      JSON.stringify(params),
    );
    expect(keys[0]).toContain("momentaryEvents");
    expect(keys[0]).not.toBe(keys[1]);
  });
});

describe("getDischargeRate tool", () => {
  let tools: ReturnType<typeof createCalculationTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    tools = createCalculationTools(mockEnv, testActor());
  });

  it("should return specific discharge rate", async () => {
    mockGetBatteryById.mockResolvedValue({
      battery: { id: 1, model_name: "EV12-100" },
      discharge_rates: {
        "1.75": { "60": 85, "180": 35 },
      },
    });

    const result = await tools.getDischargeRate.execute!(
      { batteryId: 1, durationMinutes: 60, endVoltageVpc: 1.75 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(result).toHaveProperty("amps", 85);
    expect(result).toHaveProperty("battery_model", "EV12-100");
    expect(result).toHaveProperty("durationMinutes", 60);
    expect(result).toHaveProperty("endVoltageVpc", 1.75);
  });

  it("should return error with available voltages when voltage not found", async () => {
    mockGetBatteryById.mockResolvedValue({
      battery: { id: 1, model_name: "EV12-100" },
      discharge_rates: {
        "1.75": { "60": 85 },
        "1.80": { "60": 78 },
      },
    });

    const result = await tools.getDischargeRate.execute!(
      { batteryId: 1, durationMinutes: 60, endVoltageVpc: 1.65 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(result).toHaveProperty("error");
    expect((result as any).error).toContain("1.65");
    expect((result as any).availableEndVoltages).toEqual(["1.75", "1.80"]);
  });

  it("should return error with available durations when duration not found", async () => {
    mockGetBatteryById.mockResolvedValue({
      battery: { id: 1, model_name: "EV12-100" },
      discharge_rates: {
        "1.75": { "60": 85, "180": 35 },
      },
    });

    const result = await tools.getDischargeRate.execute!(
      { batteryId: 1, durationMinutes: 120, endVoltageVpc: 1.75 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(result).toHaveProperty("error");
    expect((result as any).availableDurationsMinutes).toEqual([60, 180]);
  });

  it("should return error when battery not found", async () => {
    mockGetBatteryById.mockResolvedValue(null);

    const result = await tools.getDischargeRate.execute!(
      { batteryId: 999, durationMinutes: 60, endVoltageVpc: 1.75 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(result).toHaveProperty("error");
    expect((result as any).error).toContain("999");
  });
});
