/**
 * EBATT-914 Sprint 3 — the AI tool's lithium contract against the REAL engine.
 *
 * No model call and no engine mock: `calculateIEEE485BatterySize` runs LFP-1
 * exactly as the route does, so a broken 11th-argument wiring or a lost
 * `designMarginSource` shows up here as the wrong pinned figure rather than as
 * a green mock call (spec §5 Sprint 3 case 9, §3 Journey 5).
 *
 * Mocks mirror src/__tests__/ai/calculation-tools.test.ts:6-43 — the tenant
 * resolver, the catalogue reads, the cache passthrough and the `ai` tool helper.
 * The engine is deliberately NOT mocked.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantById: vi.fn(async (id: string) => ({ id, catalogScope: "tenant_plus_global" })),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: vi.fn(),
  getBatteryById: vi.fn(),
  getManufacturers: vi.fn(),
}));

vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_kv: unknown, _key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
  generateCacheKey: (name: string, params: unknown) => `test:${name}:${JSON.stringify(params)}`,
  CACHE_TTL: { CALCULATION: 300, DISCHARGE_RATE: 3600 },
}));

vi.mock("ai", () => ({
  tool: (t: unknown) => t,
}));

import { createCalculationTools } from "@/lib/ai/tools/calculation-tools";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

const mockEnv: AIEnv = {
  ANTHROPIC_API_KEY: "test-key",
  DB: { prepare: vi.fn() } as unknown as AIEnv["DB"],
};

const OPTS = { toolCallId: "test", messages: [], abortSignal: undefined as never };

/**
 * SPEC §3 Journey 5 / §8.A: 2 kW for 8 h plus 120 W for the last minute, 48 V.
 * `loadType` and `temperature` are the schema's own defaults, supplied explicitly
 * because `execute` is called directly (bypassing Zod) in this test.
 */
const ROW_ONE = {
  totalLoadWatts: 2000,
  autonomyMinutes: 480,
  momentaryLoadWatts: 120,
  momentaryDurationSeconds: 60,
  systemVoltage: 48,
  batteryType: "lithium",
  loadType: "dc" as const,
  temperature: 25,
};

describe("calculateIEEE485 — real LFP-2 engine, no margin sent", () => {
  it("returns 483 Ah / ampere-hours / racks 5–6 / default-current stamp / margin 1.1", async () => {
    const tools = createCalculationTools(mockEnv, testActor());
    const result = (await tools.calculateIEEE485.execute!(
      { ...ROW_ONE },
      OPTS,
    )) as Record<string, any>;

    expect(result.error).toBeUndefined();
    expect(result.requiredCapacityAh).toBe(483);
    expect(result.governingCheck).toBe("ampere-hours");
    expect(result.racks).toMatchObject({ required: 5, installed: 6 });
    expect(result.racks.cRateOnRequiredRacks).toEqual(expect.any(Number));
    expect(result.provisional).toBe(
      "continuous current rating not entered; 1 C assumed",
    );
    expect(result.designMargin).toBe(1.1);
    // EBATT-924: the projection forwards the ampere-hour basis voltage so the check sources 51.2 V.
    // EBATT-939: and the engine's bus-voltage disclosure ("not checked" with no voltage supplied).
    expect(result.lithiumSizing).toEqual({
      methodVersion: "LFP-2",
      ampereHourVoltage: expect.any(Number),
      voltageNote: "Bus voltage under the last load: not checked.",
      stringDesign: expect.objectContaining({
        cellsInSeries: 15,
        options: null,
        recommendedCells: null,
        warnings: [],
      }),
      recharge: expect.objectContaining({
        status: "not-sized",
        chargeTemperature: expect.objectContaining({ status: "not-checked" }),
      }),
    });
    expect(result.lithiumSizing.ampereHourVoltage).toBeGreaterThan(0);
  });

  it("projects the engine's stringDesign values for the entered float window", async () => {
    const tools = createCalculationTools(mockEnv, testActor());
    const result = (await tools.calculateIEEE485.execute!(
      {
        ...ROW_ONE,
        lithium: { cellsInSeries: 15, floatVoltage: 54, cellFloatMinV: 3.3, cellFloatMaxV: 3.45 },
      },
      OPTS,
    )) as Record<string, any>;

    expect(result.error).toBeUndefined();
    const design = result.lithiumSizing.stringDesign;
    expect(design.checks[0]).toMatchObject({ id: "float", status: "high", actualVpc: 3.6 });
    expect(design.options).toEqual({ minCells: 16, maxCells: 16 });
    expect(design.recommendedCells).toBe(16);
  });

  it("checks the bus at 43.50 V when a 44 V minimum and 0.50 V cable drop are supplied", async () => {
    const tools = createCalculationTools(mockEnv, testActor());
    const result = (await tools.calculateIEEE485.execute!(
      { ...ROW_ONE, minOperatingVoltage: 44, cableVoltageDrop: 0.5 },
      OPTS,
    )) as Record<string, any>;

    expect(result.error).toBeUndefined();
    const note: string = result.lithiumSizing.voltageNote;
    expect(note).toContain("Current check at 43.50 V bus");
    expect(note).toContain("44.00 V minimum operating voltage less 0.50 V cable drop");
    expect(note).not.toContain("not checked");
  });

  it("checks the bus at 44.00 V with no cable drop when only the minimum voltage is supplied", async () => {
    const tools = createCalculationTools(mockEnv, testActor());
    const result = (await tools.calculateIEEE485.execute!(
      { ...ROW_ONE, minOperatingVoltage: 44 },
      OPTS,
    )) as Record<string, any>;

    expect(result.error).toBeUndefined();
    const note: string = result.lithiumSizing.voltageNote;
    expect(note).toContain("Current check at 44.00 V bus");
    expect(note).toContain("0.00 V cable drop");
    expect(note).not.toContain("not checked");
  });

  it("echoes the server-built two-step duty cycle", async () => {
    const tools = createCalculationTools(mockEnv, testActor());
    const result = (await tools.calculateIEEE485.execute!(
      { ...ROW_ONE },
      OPTS,
    )) as Record<string, any>;

    expect(result.dutyCycle).toHaveLength(2);
    expect(result.dutyCycle[0]).toMatchObject({ startTime: 0, endTime: 480 });
    expect(result.dutyCycle[1]).toMatchObject({ startTime: 479, endTime: 480 });
  });

  it("projects a sized recharge from the entered time and per-module limit", async () => {
    const tools = createCalculationTools(mockEnv, testActor());
    const result = (await tools.calculateIEEE485.execute!(
      {
        ...ROW_ONE,
        lithium: { cellsInSeries: 15, rechargeTimeHours: 4, chargeCurrentLimitA: 100 },
      },
      OPTS,
    )) as Record<string, any>;

    expect(result.error).toBeUndefined();
    const recharge = result.lithiumSizing.recharge;
    expect(recharge.status).toBe("sized");
    expect(recharge.chargeCurrentLimitTotalA).toBe(100 * result.racks.installed);
    expect(recharge.requiredRechargeCurrentA).toBeCloseTo(recharge.ahToRestore / 4, 6);
    expect(recharge.chargerCurrentA).toBeCloseTo(
      recharge.requiredRechargeCurrentA + recharge.continuousLoadA,
      6,
    );
    const messages: string[] = recharge.messages.join(" ");
    expect(messages).toContain("within the entered charge current limit");
    expect(messages).toContain("at 4 h");
    expect(recharge.chargeEfficiencyFactor).toBe(1);
    expect(recharge.chargeEfficiencyFactorEntered).toBe(false);
  });

  it("projects a not-sized recharge with the exact message when no recharge keys are sent", async () => {
    const tools = createCalculationTools(mockEnv, testActor());
    const result = (await tools.calculateIEEE485.execute!(
      { ...ROW_ONE },
      OPTS,
    )) as Record<string, any>;

    expect(result.error).toBeUndefined();
    const recharge = result.lithiumSizing.recharge;
    expect(recharge.status).toBe("not-sized");
    expect(recharge.chargerCurrentA).toBeNull();
    expect(recharge.messages).toContain(
      "Recharge: not sized — enter a recharge time in hours.",
    );
  });
});
