/**
 * Tests for SERVER-SIDE-API Phase 1: server-side calculation migration.
 * Covers: Zod schemas, auth middleware, response helpers, calculation engines.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock("server-only", () => ({}));

// Mock next/server for response helpers
vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, opts?: { status?: number; headers?: Headers }) => ({
      body,
      status: opts?.status ?? 200,
      headers: opts?.headers ?? new Headers(),
    }),
  },
  NextRequest: vi.fn(),
}));

// Mock build-version
vi.mock("@/lib/build-version", () => ({
  BUILD_VERSION: "test-version",
}));

import { resolveDesignMargin } from "@/lib/calculations/shared/lithium-defaults";

// ============== SCHEMA VALIDATION TESTS ==============

describe("IEEE 485 Input Schema", () => {
  let ieee485InputSchema: typeof import("@/lib/calculations/shared/schemas").ieee485InputSchema;

  beforeEach(async () => {
    const mod = await import("@/lib/calculations/shared/schemas");
    ieee485InputSchema = mod.ieee485InputSchema;
  });

  const validLoad = {
    id: 1,
    type: "dc" as const,
    power: 10,
    current: (10 * 1000) / 48, // kW convention: power is 10 kW (EBATT-488 / #769)
    startTime: 0,
    endTime: 60,
    duration: 60,
    powerFactor: 1,
    inverterEfficiency: 0.92,
    description: "Test load",
  };

  it("should accept valid IEEE 485 input", () => {
    const result = ieee485InputSchema.safeParse({
      loads: [validLoad],
      batteryType: "vrla",
      temperature: 25,
      designMargin: 1.15,
      systemVoltage: 48,
    });
    expect(result.success).toBe(true);
  });

  it("should reject empty loads array", () => {
    const result = ieee485InputSchema.safeParse({
      loads: [],
      batteryType: "vrla",
    });
    expect(result.success).toBe(false);
  });

  it("should reject more than 50 loads", () => {
    const loads = Array.from({ length: 51 }, (_, i) => ({
      ...validLoad,
      id: i,
      startTime: i,
      endTime: i + 1,
      duration: 1,
    }));
    const result = ieee485InputSchema.safeParse({
      loads,
      batteryType: "vrla",
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid battery type", () => {
    const result = ieee485InputSchema.safeParse({
      loads: [validLoad],
      batteryType: "invalid",
    });
    expect(result.success).toBe(false);
  });

  it("should reject temperature below -40", () => {
    const result = ieee485InputSchema.safeParse({
      loads: [validLoad],
      batteryType: "vrla",
      temperature: -50,
    });
    expect(result.success).toBe(false);
  });

  it("should reject temperature above 60", () => {
    const result = ieee485InputSchema.safeParse({
      loads: [validLoad],
      batteryType: "vrla",
      temperature: 70,
    });
    expect(result.success).toBe(false);
  });

  it("should reject design margin below 1.0", () => {
    const result = ieee485InputSchema.safeParse({
      loads: [validLoad],
      batteryType: "vrla",
      designMargin: 0.5,
    });
    expect(result.success).toBe(false);
  });

  it("should reject design margin above 2.0", () => {
    const result = ieee485InputSchema.safeParse({
      loads: [validLoad],
      batteryType: "vrla",
      designMargin: 3.0,
    });
    expect(result.success).toBe(false);
  });

  it("should apply default values when optional fields omitted", () => {
    const result = ieee485InputSchema.safeParse({
      loads: [validLoad],
      batteryType: "vla",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.temperature).toBe(25);
      // EBATT-912 Sprint 4: no Zod default; the route's resolver owns it.
      expect(result.data.designMargin).toBeUndefined();
      expect(result.data.systemVoltage).toBe(48);
      expect(resolveDesignMargin("lithium", result.data.designMargin)).toBe(1.1);
      expect(resolveDesignMargin("vrla", result.data.designMargin)).toBe(1.15);
      expect(resolveDesignMargin("lithium", 1.15)).toBe(1.15);
      expect(resolveDesignMargin("vrla", 1.15)).toBe(1.15);
    }
  });

  it("should reject load where endTime <= startTime", () => {
    const badLoad = { ...validLoad, startTime: 60, endTime: 30 };
    const result = ieee485InputSchema.safeParse({
      loads: [badLoad],
      batteryType: "vrla",
    });
    expect(result.success).toBe(false);
  });

  it("should accept all valid battery types", () => {
    for (const bt of ["vrla", "vla", "lithium", "nicad"]) {
      const result = ieee485InputSchema.safeParse({
        loads: [validLoad],
        batteryType: bt,
      });
      expect(result.success).toBe(true);
    }
  });
});

describe("H2 Venting Input Schema", () => {
  let h2VentingInputSchema: typeof import("@/lib/calculations/shared/schemas").h2VentingInputSchema;

  beforeEach(async () => {
    const mod = await import("@/lib/calculations/shared/schemas");
    h2VentingInputSchema = mod.h2VentingInputSchema;
  });

  it("should accept valid H2 venting input", () => {
    const result = h2VentingInputSchema.safeParse({
      batteryType: "VRLA",
      chargingMethod: "Float",
      numCells: 24,
      capacityC10: 100,
    });
    expect(result.success).toBe(true);
  });

  it("should reject invalid battery type", () => {
    const result = h2VentingInputSchema.safeParse({
      batteryType: "lithium",
      chargingMethod: "Float",
      numCells: 24,
      capacityC10: 100,
    });
    expect(result.success).toBe(false);
  });

  it("should reject numCells below 1", () => {
    const result = h2VentingInputSchema.safeParse({
      batteryType: "VLA",
      chargingMethod: "Float",
      numCells: 0,
      capacityC10: 100,
    });
    expect(result.success).toBe(false);
  });

  it("should reject numCells above 1000", () => {
    const result = h2VentingInputSchema.safeParse({
      batteryType: "VLA",
      chargingMethod: "Float",
      numCells: 1001,
      capacityC10: 100,
    });
    expect(result.success).toBe(false);
  });

  it("should reject capacityC10 below 1", () => {
    const result = h2VentingInputSchema.safeParse({
      batteryType: "VLA",
      chargingMethod: "Boost",
      numCells: 24,
      capacityC10: 0,
    });
    expect(result.success).toBe(false);
  });

  it("should reject targetConcentration above 4.0", () => {
    const result = h2VentingInputSchema.safeParse({
      batteryType: "VRLA",
      chargingMethod: "Float",
      numCells: 24,
      capacityC10: 100,
      targetConcentration: 5.0,
    });
    expect(result.success).toBe(false);
  });

  it("should apply default targetConcentration of 2.0", () => {
    const result = h2VentingInputSchema.safeParse({
      batteryType: "VRLA",
      chargingMethod: "Float",
      numCells: 24,
      capacityC10: 100,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.targetConcentration).toBe(2.0);
    }
  });

  it("should accept optional room parameters", () => {
    const result = h2VentingInputSchema.safeParse({
      batteryType: "NiCad",
      chargingMethod: "Boost",
      numCells: 48,
      capacityC10: 200,
      roomVolume: 50,
      batteryVolume: 2,
      heightDifference: 3,
      temperatureDifference: 10,
    });
    expect(result.success).toBe(true);
  });
});

// ============== RESPONSE HELPERS TESTS ==============

describe("API Response Helpers", () => {
  let apiSuccess: typeof import("@/lib/api/response").apiSuccess;
  let apiError: typeof import("@/lib/api/response").apiError;

  beforeEach(async () => {
    const mod = await import("@/lib/api/response");
    apiSuccess = mod.apiSuccess;
    apiError = mod.apiError;
  });

  it("should return success envelope with result and metadata", () => {
    const response = apiSuccess({ value: 42 }, { standard: "IEEE 485-2020" }) as any;
    expect(response.body.success).toBe(true);
    expect(response.body.result).toEqual({ value: 42 });
    expect(response.body.metadata.standard).toBe("IEEE 485-2020");
    expect(response.body.metadata.apiVersion).toBe("1.0.0");
    expect(response.body.metadata.calculatedAt).toBeDefined();
    expect(response.body.metadata.requestId).toBeDefined();
  });

  it("should return error envelope with type and message", () => {
    const response = apiError("validation_error", "Bad input") as any;
    expect(response.body.success).toBe(false);
    expect(response.body.error.type).toBe("validation_error");
    expect(response.body.error.message).toBe("Bad input");
    expect(response.status).toBe(400);
  });

  it("should map error types to correct status codes", () => {
    expect((apiError("validation_error", "test") as any).status).toBe(400);
    expect((apiError("authentication_error", "test") as any).status).toBe(401);
    expect((apiError("rate_limit_exceeded", "test") as any).status).toBe(429);
    expect((apiError("internal_error", "test") as any).status).toBe(500);
  });

  it("should allow custom status code override", () => {
    const response = apiError("internal_error", "test", { status: 503 }) as any;
    expect(response.status).toBe(503);
  });

  it("should include details when provided", () => {
    const response = apiError("validation_error", "test", {
      details: { field: "loads", constraint: "minItems: 1" },
    }) as any;
    expect(response.body.error.details).toEqual({
      field: "loads",
      constraint: "minItems: 1",
    });
  });

  it("should set Cache-Control no-store on success response headers", () => {
    const response = apiSuccess({ x: 1 }, { standard: "test" }) as any;
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("should set X-Build-Version header", () => {
    const response = apiSuccess({ x: 1 }, { standard: "test" }) as any;
    expect(response.headers.get("X-Build-Version")).toBe("test-version");
  });
});

// ============== IEEE 485 ENGINE TESTS ==============

describe("IEEE 485 Calculation Engine", () => {
  /**
   * EBATT-432 Sprint 2 — the chemistry drift this program is making impossible.
   * The double cast lets the pin below compile both BEFORE Sprint 3 (the engine
   * parameters are `string`) and AFTER it (they are `IEEE485BatteryType`), so
   * the recorded value survives the type change unedited. Declared locally: the
   * identically-shaped seam in `ieee485-chemistry-drift.test.ts:79` is not
   * exported.
   */
  const drifted = (raw: string) =>
    raw as unknown as import("@/lib/calculations/shared/types").IEEE485BatteryType;

  let getKtFactor: typeof import("@/lib/calculations/server/engine-ieee485").getKtFactor;
  let getTemperatureFactor: typeof import("@/lib/calculations/server/engine-ieee485").getTemperatureFactor;
  let convertLoadToDCCurrent: typeof import("@/lib/calculations/server/engine-ieee485").convertLoadToDCCurrent;
  let calculateIEEE485BatterySize: typeof import("@/lib/calculations/server/engine-ieee485").calculateIEEE485BatterySize;
  let buildDutyCyclePeriods: typeof import("@/lib/calculations/server/engine-ieee485").buildDutyCyclePeriods;

  beforeEach(async () => {
    const mod = await import("@/lib/calculations/server/engine-ieee485");
    getKtFactor = mod.getKtFactor;
    getTemperatureFactor = mod.getTemperatureFactor;
    convertLoadToDCCurrent = mod.convertLoadToDCCurrent;
    calculateIEEE485BatterySize = mod.calculateIEEE485BatterySize;
    buildDutyCyclePeriods = mod.buildDutyCyclePeriods;
  });

  // EBATT-432: `getKtFactor` has ZERO production callers — this pin used to prove
  // nothing about a shipped surface. Sprint 1 re-pointed it at
  // `buildDutyCyclePeriods`, the exported path that returned the bad Kt instead
  // of crashing on it, and pinned that 1.0 as the DEFECT (#715). Sprint 4 has now
  // replaced the fallback with a named throw (engine-ieee485.ts:57-59), so this
  // expectation has moved with it: the forward reference this comment used to
  // carry has happened.
  it("throws on an unrecognised chemistry instead of falling back to the least conservative Kt", () => {
    const load = {
      id: 1, type: "dc" as const, power: 10, current: 0,
      startTime: 0, endTime: 60, duration: 60,
      powerFactor: 1, inverterEfficiency: 0.92, description: "",
    };
    expect(() =>
      buildDutyCyclePeriods([load], drifted("unknown"), 48),
    ).toThrow(/no capacity rating factor table/);
  });

  it("should return valid Kt factor for known battery types", () => {
    const kt = getKtFactor("vrla", 60);
    expect(kt).toBeGreaterThan(0);
    expect(kt).toBeLessThan(5);
  });

  it("should return 1.0 temperature factor at 25C", () => {
    expect(getTemperatureFactor(25)).toBe(1.0);
  });

  it("should return > 1.0 temperature factor below 25C", () => {
    expect(getTemperatureFactor(0)).toBeGreaterThan(1.0);
  });

  it("should return 1.0 temperature factor above 25C", () => {
    expect(getTemperatureFactor(40)).toBe(1.0);
  });

  it("should convert DC load to current correctly", () => {
    const load = {
      id: 1, type: "dc" as const, power: 10, current: 0,
      startTime: 0, endTime: 60, duration: 60,
      powerFactor: 1, inverterEfficiency: 0.92, description: "",
    };
    // 10kW / 48V = 208.33A
    const current = convertLoadToDCCurrent(load, 48);
    expect(current).toBeCloseTo(208.33, 1);
  });

  it("should convert AC load with power factor and efficiency", () => {
    const load = {
      id: 1, type: "ac" as const, power: 10, current: 0,
      startTime: 0, endTime: 60, duration: 60,
      powerFactor: 0.8, inverterEfficiency: 0.9, description: "",
    };
    // (10 * 0.8 * 1000) / (48 * 0.9) = 8000 / 43.2 = 185.19A
    const current = convertLoadToDCCurrent(load, 48);
    expect(current).toBeCloseTo(185.19, 0);
  });

  it("should return null for empty loads", () => {
    expect(calculateIEEE485BatterySize([], "vrla", 25, 1.15, 48)).toBeNull();
  });

  it("should calculate battery size for single load", () => {
    const load = {
      id: 1, type: "dc" as const, power: 10, current: 208,
      startTime: 0, endTime: 60, duration: 60,
      powerFactor: 1, inverterEfficiency: 0.92, description: "UPS",
    };
    const result = calculateIEEE485BatterySize([load], "vrla", 25, 1.15, 48);
    expect(result).not.toBeNull();
    expect(result!.requiredCellCapacity).toBeGreaterThan(0);
    expect(result!.cellsInSeries).toBeGreaterThan(0);
    expect(result!.periods.length).toBeGreaterThan(0);
    expect(result!.complianceNotes.length).toBeGreaterThan(0);
  });

  it("should apply higher temperature correction for cold conditions", () => {
    const load = {
      id: 1, type: "dc" as const, power: 10, current: 208,
      startTime: 0, endTime: 60, duration: 60,
      powerFactor: 1, inverterEfficiency: 0.92, description: "UPS",
    };
    const resultWarm = calculateIEEE485BatterySize([load], "vrla", 25, 1.15, 48);
    const resultCold = calculateIEEE485BatterySize([load], "vrla", 0, 1.15, 48);
    expect(resultCold!.temperatureFactor).toBeGreaterThan(
      resultWarm!.temperatureFactor,
    );
    expect(resultWarm!.temperatureFactor).toBe(1.0);
  });

  it("should generate warnings for sub-zero temperature", () => {
    const load = {
      id: 1, type: "dc" as const, power: 10, current: 208,
      startTime: 0, endTime: 60, duration: 60,
      powerFactor: 1, inverterEfficiency: 0.92, description: "UPS",
    };
    const result = calculateIEEE485BatterySize([load], "vrla", -10, 1.15, 48);
    expect(result!.warnings.some((w) => w.includes("Sub-zero"))).toBe(true);
  });

  it("holds the correction factor at 1.300 below the table and discloses it as not an IEEE 485 value", async () => {
    // EBATT-461 Sprint 3 / ADR-017 (h.1), ADR-018 (k). 0 °C is below the
    // coldest IEEE 485-2020 Table 1 row (4.4 °C), so the factor is CLAMPED to
    // that row's 1.300 rather than extrapolated — the standard defers
    // below-range temperatures to the manufacturer and no row may be invented.
    // The pin is exact because the clamp is a constant, not an interpolation.
    // The unit-level counterpart of the spec's §8.A RA-3/RA-4. Expires with
    // EBATT-461 / ADR-017 (h.1).
    const { BELOW_TABLE_WARNING_PREFIX } = await import(
      "@/lib/calculations/server/temperature-correction"
    );
    const load = {
      id: 1, type: "dc" as const, power: 10, current: 208,
      startTime: 0, endTime: 60, duration: 60,
      powerFactor: 1, inverterEfficiency: 0.92, description: "UPS",
    };
    const result = calculateIEEE485BatterySize([load], "vrla", 0, 1.15, 48);
    expect(result).not.toBeNull();
    expect(result!.temperatureFactor).toBe(1.3);
    // Pin the ASSEMBLED sentence, not just its prefix. Sprint 2 pins the four
    // RA-4 constraints on the CONSTANT; the suffix is authored in the engine
    // and, until this assertion, nothing outside the engine asserted it. This
    // warning IS the safety control the §6.3.2 gate rests on: appending an
    // attribution to its second half would otherwise stay green until the
    // Sprint 6 preview probe, three sprints from the cause.
    const belowTableWarning = result!.warnings.find((w) =>
      w.startsWith(BELOW_TABLE_WARNING_PREFIX),
    );
    expect(belowTableWarning).toBeDefined();
    // Names the table limit it fell below, and the held factor it is disclosing.
    expect(belowTableWarning).toContain("4.4");
    expect(belowTableWarning).toContain("1.300");
    // The held value is NOT from the standard, so the sentence must carry no
    // clause attribution and no rival-method name. Counterpart of §8.A RA-4,
    // not a replacement for it.
    expect(belowTableWarning).not.toMatch(/§6\.3\.2|Peukert|per IEEE 485/);
    // The clamped value is NOT from the standard, so nothing may attribute it
    // to the clause: the §6.3.2 compliance note is suppressed on this path.
    expect(
      result!.complianceNotes.some((n) =>
        /Temperature correction factor .* applied per/.test(n),
      ),
    ).toBe(false);
  });
});

// ============== H2 VENTING ENGINE TESTS ==============

describe("H2 Venting Calculation Engine", () => {
  let calculateHydrogenProduction: typeof import("@/lib/calculations/server/engine-h2-venting").calculateHydrogenProduction;
  let calculateComplianceVentilationFlow: typeof import("@/lib/calculations/server/engine-h2-venting").calculateComplianceVentilationFlow;
  let calculateAirChanges: typeof import("@/lib/calculations/server/engine-h2-venting").calculateAirChanges;
  let calculateApertureAreaStandard: typeof import("@/lib/calculations/server/engine-h2-venting").calculateApertureAreaStandard;
  let calculateEquivalentDiameter: typeof import("@/lib/calculations/server/engine-h2-venting").calculateEquivalentDiameter;
  let calculateHydrogenVenting: typeof import("@/lib/calculations/server/engine-h2-venting").calculateHydrogenVenting;

  beforeEach(async () => {
    const mod = await import("@/lib/calculations/server/engine-h2-venting");
    calculateHydrogenProduction = mod.calculateHydrogenProduction;
    calculateComplianceVentilationFlow = mod.calculateComplianceVentilationFlow;
    calculateAirChanges = mod.calculateAirChanges;
    calculateApertureAreaStandard = mod.calculateApertureAreaStandard;
    calculateEquivalentDiameter = mod.calculateEquivalentDiameter;
    calculateHydrogenVenting = mod.calculateHydrogenVenting;
  });

  it("should return 0 hydrogen production for zero cells", () => {
    expect(calculateHydrogenProduction("VRLA", "Float", 0, 100)).toBe(0);
  });

  it("should return 0 hydrogen production for zero capacity", () => {
    expect(calculateHydrogenProduction("VLA", "Float", 24, 0)).toBe(0);
  });

  it("should calculate positive hydrogen production for valid input", () => {
    const h2 = calculateHydrogenProduction("VLA", "Float", 24, 100);
    expect(h2).toBeGreaterThan(0);
  });

  it("should produce more hydrogen with Boost vs Float charging", () => {
    const floatH2 = calculateHydrogenProduction("VLA", "Float", 24, 100);
    const boostH2 = calculateHydrogenProduction("VLA", "Boost", 24, 100);
    expect(boostH2).toBeGreaterThan(floatH2);
  });

  it("should calculate the EN 50272-2 compliance ventilation flow Q", () => {
    // Q = 0.05 * n * Igas * C10 / 1000; VRLA/Float, n=24, Igas=1, C10=100 => 0.12
    const flow = calculateComplianceVentilationFlow("VRLA", "Float", 24, 100);
    expect(flow).toBeCloseTo(0.12, 6);
  });

  it("should return 0 compliance ventilation flow for zero cells", () => {
    expect(calculateComplianceVentilationFlow("VRLA", "Float", 0, 100)).toBe(0);
  });

  // ---- EBATT-BUGFIX-510 golden cases (#510) ----
  // Hand-worked from EN 50272-2 (NOT derived from the engine under test):
  //   Q   = 0.05   * n * Igas * C10 / 1000   [m3/h] (required ventilation flow)
  //   A   = 28 * Q                           [cm2]  (floor 100)
  //   Qh2 = 0.42e-3 * n * Igas * C10 / 1000  [m3/h] (true generation, display-only)
  // These MUST fail against the pre-fix engine (which divided by 100000 and
  // double-diluted the flow) and pass after the fix.

  it("golden — VRLA/Float n=24 Igas=1 C10=100 => Q=0.12, A=100(floor), Qh2=0.001008", () => {
    const r = calculateHydrogenVenting({
      batteryType: "VRLA",
      chargingMethod: "Float",
      numCells: 24,
      capacityC10: 100,
    });
    expect(r.ventilationFlow).toBeCloseTo(0.12, 6);
    expect(r.apertureAreaStandard).toBeCloseTo(100, 6); // 28*0.12=3.36 floored to 100
    expect(r.hydrogenProduction).toBeCloseTo(0.001008, 8);
  });

  it("golden — VLA/Boost n=104 Igas=20 C10=1360 => Q=141.44, A=3960.32, Qh2=1.188096", () => {
    const r = calculateHydrogenVenting({
      batteryType: "VLA",
      chargingMethod: "Boost",
      numCells: 104,
      capacityC10: 1360,
    });
    expect(r.ventilationFlow).toBeCloseTo(141.44, 5);
    expect(r.apertureAreaStandard).toBeCloseTo(3960.32, 5);
    expect(r.hydrogenProduction).toBeCloseTo(1.188096, 6);
  });

  it("golden — VRLA/Boost n=240 Igas=8 C10=500 => Q=48.0, A=1344, Qh2=0.4032", () => {
    const r = calculateHydrogenVenting({
      batteryType: "VRLA",
      chargingMethod: "Boost",
      numCells: 240,
      capacityC10: 500,
    });
    expect(r.ventilationFlow).toBeCloseTo(48.0, 6);
    expect(r.apertureAreaStandard).toBeCloseTo(1344, 5);
    expect(r.hydrogenProduction).toBeCloseTo(0.4032, 6);
  });

  // EBATT-BUGFIX-2587 — NiCad/Boost I_gas is 50 mA/Ah (EN 50272-2:2001 Table 1:
  // I_boost 10 × f_g 1 × f_s 5), not the pre-fix 20.
  it("golden — NiCad/Boost n=92 Igas=50 C10=200 => Q=46.0, A=1288, Qh2=0.3864", () => {
    // Q   = 0.05 * 92 * 50 * 200 / 1000 = 46.0
    // A   = 28 * 46.0 = 1288
    // Qh2 = 0.42e-3 * 92 * 50 * 200 / 1000 = 0.3864
    const r = calculateHydrogenVenting({
      batteryType: "NiCad",
      chargingMethod: "Boost",
      numCells: 92,
      capacityC10: 200,
    });
    expect(r.gasEvolutionCurrent).toBe(50);
    expect(r.ventilationFlow).toBeCloseTo(46.0, 6);
    expect(r.apertureAreaStandard).toBeCloseTo(1288, 5);
    expect(r.hydrogenProduction).toBeCloseTo(0.3864, 6);
  });

  it("should calculate air changes correctly", () => {
    const ach = calculateAirChanges(10, 50, 2);
    // 10 / (50 - 2) = 0.2083
    expect(ach).toBeCloseTo(0.2083, 3);
  });

  it("should return 0 air changes when net volume is 0", () => {
    expect(calculateAirChanges(10, 5, 5)).toBe(0);
  });

  it("should calculate positive aperture area for positive flow", () => {
    const area = calculateApertureAreaStandard(0.5);
    expect(area).toBeGreaterThan(0);
  });

  it("should return minimum aperture for zero flow", () => {
    const area = calculateApertureAreaStandard(0);
    expect(area).toBeGreaterThan(0); // minimum aperture area
  });

  it("should calculate equivalent diameter from area", () => {
    const diameter = calculateEquivalentDiameter(100);
    // 2 * sqrt(100 / PI) = 2 * 5.642 = 11.284
    expect(diameter).toBeCloseTo(11.284, 2);
  });

  it("should run full H2 venting calculation", () => {
    const result = calculateHydrogenVenting({
      batteryType: "VLA",
      chargingMethod: "Boost",
      numCells: 48,
      capacityC10: 200,
      targetConcentration: 2.0,
      roomVolume: 50,
      batteryVolume: 3,
    });
    expect(result.hydrogenProduction).toBeGreaterThan(0);
    expect(result.ventilationFlow).toBeGreaterThan(0);
    expect(result.apertureAreaStandard).toBeGreaterThan(0);
    expect(result.equivalentDiameter).toBeGreaterThan(0);
    expect(result.gasEvolutionCurrent).toBeGreaterThan(0);
    expect(result.complianceNotes.length).toBeGreaterThan(0);
    expect(result.airChangesPerHour).toBeDefined();
    expect(result.airChangesPerHour).toBeGreaterThan(0);
  });

  it("should warn about VLA + Boost combination", () => {
    const result = calculateHydrogenVenting({
      batteryType: "VLA",
      chargingMethod: "Boost",
      numCells: 48,
      capacityC10: 200,
    });
    expect(result.warnings.some((w) => w.includes("VLA") && w.includes("boost"))).toBe(true);
  });

  it("should include stack effect when height difference provided", () => {
    const result = calculateHydrogenVenting({
      batteryType: "VRLA",
      chargingMethod: "Float",
      numCells: 24,
      capacityC10: 100,
      heightDifference: 3,
      temperatureDifference: 10,
    });
    expect(result.apertureAreaEnhanced).toBeDefined();
  });
});

// ============== AUTH MIDDLEWARE TESTS ==============

describe("Auth Middleware", () => {
  let authenticateRequest: typeof import("@/lib/api/auth-middleware").authenticateRequest;

  beforeEach(async () => {
    vi.resetModules();
    // Mock getCurrentUser to return a user with tenantId
    vi.doMock("@/lib/auth/session", () => ({
      getCurrentUser: vi.fn().mockResolvedValue({
        user: { id: "user-123", email: "test@example.com" },
        session: { id: "sess-1" },
        tenantId: "ebatt",
      }),
    }));
    // Mock resolveTenant to return default ebatt config
    vi.doMock("@/lib/api/tenant", () => ({
      resolveTenant: vi.fn().mockResolvedValue({
        id: "ebatt",
        name: "eBatt.ai",
        domain: "ebatt.ai",
        displayName: "eBatt.ai",
        fromEmail: "eBatt.ai <reports@ebatt.ai>",
        replyToEmail: "support@ebatt.ai",
        corsOrigin: "https://ebatt.ai",
        cookieDomain: "ebatt.ai",
        stripeProductPrefix: "eBatt.ai",
        sourceSite: "ebatt.ai",
      }),
    }));
    // Mock API key modules (auth-middleware now imports these)
    vi.doMock("@/lib/api-keys/generate", () => ({
      hashKey: vi.fn().mockResolvedValue("mocked-hash"),
    }));
    vi.doMock("@/lib/api-keys/queries", () => ({
      getApiKeyByHash: vi.fn().mockResolvedValue(null),
      updateLastUsed: vi.fn().mockResolvedValue(undefined),
      mapRateLimitTier: vi.fn().mockReturnValue("free"),
    }));
    vi.doMock("@/lib/api-keys/rate-limiter", () => ({
      checkApiKeyRateLimit: vi.fn().mockReturnValue(true),
    }));
    // EBATT-656 Sprint 1: the real middleware now resolves an actor on every success path.
    vi.doMock("@/lib/orgs/actor-context", () => ({
      loadActorContext: vi.fn().mockResolvedValue({
        org: null,
        membershipRole: null,
        projectAccess: null,
        canSeeCost: false,
        capabilities: [],
        isOperatorStaff: false,
      }),
    }));
    const mod = await import("@/lib/api/auth-middleware");
    authenticateRequest = mod.authenticateRequest;
  });

  it("should return 401 for invalid API key (unknown key)", async () => {
    const request = {
      headers: new Headers({ Authorization: "Bearer ek_live_abc123" }),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(401);
    }
  });

  it("should succeed for valid session auth", async () => {
    const request = {
      headers: new Headers({}),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.context.authMethod).toBe("session");
      expect(result.context.userId).toBe("user-123");
      expect(result.context.email).toBe("test@example.com");
      expect(result.context.actor).toEqual({
        org: null,
        membershipRole: null,
        projectAccess: null,
        canSeeCost: false,
        capabilities: [],
        isOperatorStaff: false,
      });
    }
  });

  it("should return 401 when no session exists", async () => {
    vi.resetModules();
    vi.doMock("@/lib/auth/session", () => ({
      getCurrentUser: vi.fn().mockResolvedValue(null),
    }));
    vi.doMock("@/lib/build-version", () => ({
      BUILD_VERSION: "test-version",
    }));
    vi.doMock("@/lib/api/tenant", () => ({
      resolveTenant: vi.fn().mockResolvedValue({
        id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai",
        cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai",
        fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai",
        stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai",
      }),
    }));
    vi.doMock("@/lib/api-keys/generate", () => ({
      hashKey: vi.fn().mockResolvedValue("mocked-hash"),
    }));
    vi.doMock("@/lib/api-keys/queries", () => ({
      getApiKeyByHash: vi.fn().mockResolvedValue(null),
      updateLastUsed: vi.fn().mockResolvedValue(undefined),
      mapRateLimitTier: vi.fn().mockReturnValue("free"),
    }));
    vi.doMock("@/lib/api-keys/rate-limiter", () => ({
      checkApiKeyRateLimit: vi.fn().mockReturnValue(true),
    }));
    const mod = await import("@/lib/api/auth-middleware");
    const request = {
      headers: new Headers({}),
    } as any;
    const result = await mod.authenticateRequest(request, { DB: {} as any });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(401);
    }
  });

  it("should return 403 for session auth from disallowed origin", async () => {
    const request = {
      headers: new Headers({ Origin: "https://evil.com" }),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(403);
      expect(result.error).toContain("API key");
    }
  });

  it("should allow session auth from ebatt.ai origin", async () => {
    const request = {
      headers: new Headers({ Origin: "https://ebatt.ai" }),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });
    expect(result.success).toBe(true);
  });

  it("should allow session auth from localhost for development", async () => {
    const request = {
      headers: new Headers({ Origin: "http://localhost:3000", Host: "localhost:3000" }),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });
    expect(result.success).toBe(true);
  });

  it("should refuse a localhost Origin on the ebatt.ai host (#1925)", async () => {
    const request = {
      headers: new Headers({ Origin: "http://localhost:3000", Host: "ebatt.ai" }),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(403);
      expect(result.error).toContain("only available from");
    }
  });

  it("should allow session auth when no Origin header (same-origin)", async () => {
    const request = {
      headers: new Headers({}),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });
    expect(result.success).toBe(true);
  });
});
