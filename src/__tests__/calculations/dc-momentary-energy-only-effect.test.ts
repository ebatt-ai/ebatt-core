/**
 * EBATT-765 (ruling I, #701) — the engine effect MOMENTARY_LOAD_NOTE claims, at
 * unit level (spec §5 cases 9–10; claim ↔ effect parity).
 *
 * The sentence says a momentary row's energy reaches the energy demand while its
 * discharge rate is not modelled, and that the capacity rating factor and the
 * continuous load current come from the continuous row alone. These cases go red
 * if the engine ever stops behaving that way, and then the sentence must change
 * with it. The same two facts are asserted against a real preview by §8.A
 * RA-765c and RA-765d (scripts/verify-ebatt-765-dcsc-momentary-energy-only.ts).
 *
 * Read-only use of the engine: nothing under src/lib/calculations/server/ is
 * edited by EBATT-765.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { DcLoadInput, DcSystemCalculationInput } from "@/lib/calculations/shared/dc-system-types";

// Mock server-only (Next.js build guard — no-op in tests), as dc-system-engine.test.ts does.
vi.mock("server-only", () => ({}));

type Engine = typeof import("@/lib/calculations/server/dc-system/engine");

/** Energy tolerance (Wh, absolute) and capacity tolerance (relative), spec §5. */
const ENERGY_TOLERANCE_WH = 1e-9;
const RELATIVE_TOLERANCE = 1e-12;
const MINUTES_PER_HOUR = 60;

const CONTINUOUS: DcLoadInput = { isContinuous: true, powerWatts: 500, durationMinutes: 480 };
/** 2,000 W × 1 min and 200 W × 10 min: the same 33.3 Wh at a tenth of the rate. */
const SHORT_HIGH: DcLoadInput = { isContinuous: false, powerWatts: 2000, durationMinutes: 1 };
const LONG_LOW: DcLoadInput = { isContinuous: false, powerWatts: 200, durationMinutes: 10 };

function inputWith(loads: DcLoadInput[]): DcSystemCalculationInput {
  return {
    nominalBatteryVoltage: 48,
    batteryTemperatureDegreesC: 25,
    depthOfDischargePercent: 75,
    rechargeRatePercent: 10,
    futureGrowthContingencyPercent: 0,
    designMarginPercent: 0,
    loads,
  };
}

function relativeDifference(a: number, b: number): number {
  return Math.abs(a - b) / Math.abs(b);
}

describe("EBATT-765 — momentary loads count as energy only in computeDcSystemDemand", () => {
  let engine: Engine;
  beforeAll(async () => {
    engine = await import("@/lib/calculations/server/dc-system/engine");
  });

  it("case 9: should add a momentary row's energy and watts but leave the rating factor and load current unchanged", () => {
    const base = engine.computeDcSystemDemand(inputWith([CONTINUOUS]));
    const withMomentary = engine.computeDcSystemDemand(inputWith([CONTINUOUS, SHORT_HIGH]));

    expect(withMomentary.capacityRatingFactor).toBe(base.capacityRatingFactor);
    expect(withMomentary.continuousLoadCurrentA).toBe(base.continuousLoadCurrentA);
    expect(withMomentary.totalLoadWatts).toBe(base.totalLoadWatts + SHORT_HIGH.powerWatts);
    const addedWh = (SHORT_HIGH.powerWatts * SHORT_HIGH.durationMinutes) / MINUTES_PER_HOUR;
    expect(Math.abs(withMomentary.totalEnergyDemandWh - (base.totalEnergyDemandWh + addedWh))).toBeLessThanOrEqual(
      ENERGY_TOLERANCE_WH,
    );
    // Non-vacuity: the momentary row did move the sizing, through energy alone.
    expect(withMomentary.optimumBatteryCapacityAh).toBeGreaterThan(base.optimumBatteryCapacityAh);
  });

  it("case 10: should size the same capacity for equal momentary energy at a tenth of the rate", () => {
    const shortHigh = engine.computeDcSystemDemand(inputWith([CONTINUOUS, SHORT_HIGH]));
    const longLow = engine.computeDcSystemDemand(inputWith([CONTINUOUS, LONG_LOW]));

    expect(relativeDifference(longLow.optimumBatteryCapacityAh, shortHigh.optimumBatteryCapacityAh)).toBeLessThanOrEqual(
      RELATIVE_TOLERANCE,
    );
    // The rate really differs by 10×, so equality above is the rate not being modelled.
    expect(SHORT_HIGH.powerWatts / LONG_LOW.powerWatts).toBe(10);
  });
});
