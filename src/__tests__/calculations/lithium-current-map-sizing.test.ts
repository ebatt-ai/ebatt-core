/**
 * EBATT-977 Sprint 3 — the sizing seam (SPEC §4.3 / §5 S3 cases 1–6).
 *
 * `sizeLithiumStandby` takes an optional stored map, evaluates it after the
 * current check and before the low-charge rule, re-reads it when low charge
 * grows the battery further, and returns the map block. With no map every
 * figure is byte-identical to LFP-2.
 */
import { describe, expect, it, vi } from "vitest";

// The module `import "server-only"`, which throws outside a react-server
// condition. MUST precede the subject imports.
vi.mock("server-only", () => ({}));

import { sizeLithiumStandby } from "@/lib/calculations/server/lithium/capacity-sizing";
import {
  CURRENT_MAP_PARTIAL_STAMP,
  type LithiumCurrentMapCell,
  type LithiumCurrentMapInput,
} from "@/lib/calculations/shared/ieee485-lithium-result";
import {
  LithiumSizingInputError,
  type LithiumSizingFactors,
  type LithiumSizingInput,
} from "@/lib/calculations/shared/lithium-sizing-types";

/** ADR-077 defaults from SPEC §4.4. */
const DEFAULT_FACTORS: LithiumSizingFactors = {
  designMargin: { value: 0.1, source: "default" },
  usableFraction: { value: 0.95, source: "default" },
  coldCapacityFraction: { value: null, source: "default" },
  endOfLifeFraction: { value: 0.8, source: "default" },
  continuousC: { value: 1, source: "default" },
  shortTimeTiers: { value: [], source: "default" },
  recoverySeconds: { value: null, source: "default" },
  lowChargeContinuousC: { value: null, source: "default" },
  rackAh: { value: 100, source: "default" },
};

function cell(
  temperatureC: number,
  stateOfChargePct: number,
  continuousA: number,
): LithiumCurrentMapCell {
  return {
    temperature_c: temperatureC,
    state_of_charge_pct: stateOfChargePct,
    continuous_a: continuousA,
    short_time_a: null,
    short_time_seconds: null,
  };
}

/** The §8.A duty cycle as the seam sees it: 10 A × 9 h then 60 A × 10 min. */
const SA_STEPS = [
  { startTime: 0, endTime: 540, amperes: 10 },
  { startTime: 540, endTime: 550, amperes: 60 },
];

function saInput(overrides: Partial<LithiumSizingInput> = {}): LithiumSizingInput {
  return {
    steps: SA_STEPS,
    cellsInSeries: 15,
    systemVoltage: 48,
    temperatureC: 0,
    factors: { ...DEFAULT_FACTORS },
    ...overrides,
  };
}

/** The full map: 30 A at 20 % state of charge, 100 A at 80 %, both at 0 °C. */
const FULL_MAP: LithiumCurrentMapInput = {
  cells: [cell(0, 20, 30), cell(0, 80, 100)],
  moduleAh: 100,
};

describe("sizeLithiumStandby — no map", () => {
  it("should return the same result with no map and an explicit null map", () => {
    const without = sizeLithiumStandby(saInput());
    const withNull = sizeLithiumStandby(saInput(), null);
    expect(withNull).toEqual(without);
    expect("currentMap" in without).toBe(false);
    expect("currentMap" in withNull).toBe(false);
  });
});

describe("sizeLithiumStandby — the §8.A full map through the seam", () => {
  it("should grow to 300 Ah and report the map as the governor", () => {
    const result = sizeLithiumStandby(saInput(), FULL_MAP);
    expect(result.ratedAh).toBeCloseTo(300, 6);
    expect(result.ratedAhOneDecimal).toBe(300);
    expect(result.headlineAh).toBe(300);
    expect(result.governedBy).toBe("current");
    expect(result.racks.racksRequired).toBe(3);
    expect(result.racks.racksInstalled).toBe(4);
    expect(result.working.sizedBy).toBe("the current limit");
    expect(result.warnings).toEqual([]);
    expect(result.currentMap).toBeDefined();
    const check = result.currentMap!;
    expect(check.status).toBe("applied");
    expect(check.designTemperatureC).toBe(0);
    expect(check.appliedTemperatureC).toBe(0);
    expect(check.moduleAh).toBe(100);
    expect(check.modulesRequired).toBe(3);
    expect(check.requiredAh).toBeCloseTo(300, 6);
    expect(check.governed).toBe(true);
    expect(check.governing).not.toBeNull();
    expect(check.governing!.stepIndex).toBe(1);
    expect(check.governing!.amperes).toBe(60);
    expect(check.governing!.requiredAmperes).toBeCloseTo(66, 6);
    expect(check.governing!.stateOfChargePct).toBe(20);
    expect(check.governing!.limitA).toBe(30);
    expect(check.governing!.limitBasis).toBe("continuous");
    expect(check.steps).toHaveLength(2);
    const peak = check.steps[1];
    expect(peak.startStateOfCharge).toBeCloseTo(0.625, 6);
    expect(peak.stateOfChargePct).toBe(20);
    expect(peak.limitA).toBe(30);
    expect(peak.limitBasis).toBe("continuous");
    expect(peak.moduleCurrentA).toBeCloseTo(20, 6);
    expect(check.messages).toHaveLength(2);
    expect(check.messages[1]).toMatch(/step 2/);
    expect(check.messages[1]).toMatch(/30\.0 A/);
  });

  it("should keep the map's module count when the entered rack size is smaller", () => {
    const input = saInput({
      factors: { ...DEFAULT_FACTORS, rackAh: { value: 50, source: "entered" } },
    });
    const result = sizeLithiumStandby(input, FULL_MAP);
    expect(result.ratedAh).toBeCloseTo(300, 6);
    expect(result.currentMap!.modulesRequired).toBe(3);
    expect(result.racks.racksRequired).toBe(6);
    expect(result.racks.racksInstalled).toBe(7);
  });

  it("should divide by the catalogue module's Ah, not the entered rack size", () => {
    const result = sizeLithiumStandby(
      {
        steps: [{ startTime: 0, endTime: 10, amperes: 700 }],
        cellsInSeries: 15,
        systemVoltage: 48,
        temperatureC: 0,
        factors: { ...DEFAULT_FACTORS },
      },
      { cells: [cell(0, 0, 140)], moduleAh: 280 },
    );
    expect(result.ratedAh).toBeCloseTo(1680, 6);
    expect(result.currentMap!.modulesRequired).toBe(6);
    expect(result.governedBy).toBe("current");
  });
});

describe("sizeLithiumStandby — a partial map", () => {
  it("should stamp provisional and keep the ampere-hour size", () => {
    const result = sizeLithiumStandby(saInput(), {
      cells: [cell(0, 80, 100)],
      moduleAh: 100,
    });
    expect(result.ratedAhOneDecimal).toBe(144.7);
    expect(result.governedBy).toBe("ampere-hours");
    expect(result.currentMap!.status).toBe("partial");
    expect(result.currentMap!.governed).toBe(false);
    expect(result.currentMap!.requiredAh).toBeCloseTo(144.736842, 5);
    expect(result.provisional).toMatch(/^no cold derate applied/);
    expect(result.provisional).toMatch(new RegExp(`${CURRENT_MAP_PARTIAL_STAMP}$`));
  });
});

describe("sizeLithiumStandby — low charge after the map", () => {
  it("should suppress the low-charge warning when the map grows the battery", () => {
    const result = sizeLithiumStandby(saInput(), FULL_MAP);
    expect(result.warnings).toEqual([]);
    expect(result.lowCharge.warning).toBeNull();
  });

  it("should re-read the map at the low-charge size", () => {
    const input = saInput({
      factors: {
        ...DEFAULT_FACTORS,
        lowChargeContinuousC: { value: 0.1, source: "entered" },
      },
    });
    const result = sizeLithiumStandby(input, {
      cells: [cell(0, 50, 30), cell(0, 80, 100)],
      moduleAh: 100,
    });
    expect(result.ratedAh).toBeCloseTo(178.571429, 5);
    expect(result.governedBy).toBe("low-charge");
    expect(result.currentMap!.governed).toBe(false);
    expect(result.currentMap!.requiredAh).toBeCloseTo(178.571429, 5);
    const peak = result.currentMap!.steps[1];
    expect(peak.limitA).toBeNull();
    // 178.571429 × 0.8 = 142.857 Ah basis; 90 Ah removed before step 2 → 37 %.
    expect(peak.startStateOfCharge).toBeCloseTo(0.37, 4);
    expect(result.racks.racksRequired).toBe(2);
    expect(result.racks.racksInstalled).toBe(3);
    expect(result.lowCharge.warning).not.toBeNull();
  });
});

describe("sizeLithiumStandby — refusals and immutability", () => {
  it("should refuse a design temperature below the coldest map row", () => {
    const map: LithiumCurrentMapInput = { cells: [cell(25, 0, 100)], moduleAh: 100 };
    expect(() => sizeLithiumStandby(saInput(), map)).toThrow(LithiumSizingInputError);
    expect(() => sizeLithiumStandby(saInput(), map)).toThrow(/coldest current-map row 25 °C/);
  });

  it("should not mutate the map or the input", () => {
    const input = saInput();
    const map = structuredClone(FULL_MAP);
    const inputCopy = structuredClone(input);
    sizeLithiumStandby(input, map);
    expect(map).toEqual(FULL_MAP);
    expect(input).toEqual(inputCopy);
  });
});
