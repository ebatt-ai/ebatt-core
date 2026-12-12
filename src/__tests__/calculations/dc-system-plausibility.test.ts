/**
 * EBATT-671 Sprint 1 — DC system plausibility checks (spec §4.2, test cases 1–7).
 * The checks are non-blocking warnings (08 §3.2 item 4). The heat estimate is
 * extracted from engine.ts:195; case 2's parity figure is the one
 * dc-system-engine.test.ts pins through recommendDcSystems.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock("server-only", () => ({}));

type Engine = typeof import("@/lib/calculations/server/dc-system/engine");
type Plausibility = typeof import("@/lib/calculations/server/dc-system/plausibility");
type PlausibilityInput = Parameters<Plausibility["checkDcSystemPlausibility"]>[0];

let engine: Engine;
let plausibility: Plausibility;

beforeAll(async () => {
  // Dynamic imports resolve AFTER the server-only mock above.
  engine = await import("@/lib/calculations/server/dc-system/engine");
  plausibility = await import("@/lib/calculations/server/dc-system/plausibility");
});

/** Defaults: 48 V / 100 A, 200 Ah, 500 × 500 × 400 mm (100 L, 96 Wh/L), no heat output. */
function makeInput(overrides: Partial<PlausibilityInput> = {}): PlausibilityInput {
  return {
    systemCode: "T-1",
    batteryVoltage: 48,
    chargerAmps: 100,
    batteryCapacityAmpHours: 200,
    batteryEnclosureHeightMm: 500,
    batteryEnclosureWidthMm: 500,
    batteryEnclosureDepthMm: 400,
    heatOutputW: null,
    ...overrides,
  };
}

describe("estimateTypicalHeatLoadW", () => {
  it("should compute 600 W for 100 A at 48 V", () => {
    expect(engine.estimateTypicalHeatLoadW(100, 48)).toBe(600);
  });

  it("should compute 2025 W for 150 A at 108 V, the figure the engine test pins", () => {
    expect(engine.estimateTypicalHeatLoadW(150, 108)).toBe(2025);
  });
});

describe("checkDcSystemPlausibility", () => {
  it("should warn only when heat output exceeds 3× the estimate (strict >)", () => {
    expect(plausibility.checkDcSystemPlausibility(makeInput({ heatOutputW: 1800 }))).toEqual([]);

    const warnings = plausibility.checkDcSystemPlausibility(makeInput({ heatOutputW: 1801 }));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      systemCode: "T-1",
      code: "heat_output_above_estimate",
    });
    expect(warnings[0].message).toContain("600 W");
  });

  it("should not warn when heat output is null", () => {
    const warnings = plausibility.checkDcSystemPlausibility(makeInput({ heatOutputW: null }));
    expect(warnings.filter((w) => w.code === "heat_output_above_estimate")).toEqual([]);
  });

  it("should not warn on a plausible 96 Wh/L battery (48 V × 200 Ah in 100 L)", () => {
    expect(plausibility.checkDcSystemPlausibility(makeInput())).toEqual([]);
  });

  it("should warn high at 9,600 Wh/L and low at 1.2 Wh/L", () => {
    const high = plausibility.checkDcSystemPlausibility(
      makeInput({
        batteryEnclosureHeightMm: 100,
        batteryEnclosureWidthMm: 100,
        batteryEnclosureDepthMm: 100,
      }),
    );
    expect(high).toHaveLength(1);
    expect(high[0].code).toBe("battery_energy_density_high");

    const low = plausibility.checkDcSystemPlausibility(
      makeInput({
        batteryEnclosureHeightMm: 2000,
        batteryEnclosureWidthMm: 2000,
        batteryEnclosureDepthMm: 2000,
      }),
    );
    expect(low).toHaveLength(1);
    expect(low[0].code).toBe("battery_energy_density_low");
  });

  it("should skip the density check when any enclosure dimension is 0", () => {
    for (const dimension of [
      "batteryEnclosureHeightMm",
      "batteryEnclosureWidthMm",
      "batteryEnclosureDepthMm",
    ] as const) {
      const warnings = plausibility.checkDcSystemPlausibility(makeInput({ [dimension]: 0 }));
      expect(warnings).toEqual([]);
    }
  });

  it("should still run the heat check with a zero enclosure dimension", () => {
    const warnings = plausibility.checkDcSystemPlausibility(
      makeInput({ batteryEnclosureHeightMm: 0, heatOutputW: 1801 }),
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0].code).toBe("heat_output_above_estimate");
  });

  it("should pin the exported threshold constants", () => {
    expect(plausibility.HEAT_OUTPUT_ESTIMATE_RATIO_MAX).toBe(3);
    expect(plausibility.BATTERY_WH_PER_LITRE_MIN).toBe(2);
    expect(plausibility.BATTERY_WH_PER_LITRE_MAX).toBe(400);
  });
});
