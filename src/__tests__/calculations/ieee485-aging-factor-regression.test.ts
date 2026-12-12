/**
 * Regression pin for #638 — a caller-supplied aging factor must actually reach
 * the sizing arithmetic.
 *
 * Before this fix no caller could override it: the engine read
 * `BATTERY_SPECS[batteryType].agingFactor` unconditionally, so the AI tool and
 * the public REST route both collected the value and discarded it, then
 * reported the chemistry default back as though it were the user's. Aging
 * factor multiplies required capacity LINEARLY, so an engineer entering 1.5 for
 * a long-service installation silently received a 1.25 sizing — a 20 %
 * undersize on the headline number of a paid report.
 *
 * Runs the REAL engine with nothing mocked, in the same spirit as
 * `ieee485-momentary-regression.test.ts`: a guard over the tool schema proves
 * the wiring, but only arithmetic proves the number moved.
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'`, which throws outside a
// react-server condition. Precedent: ieee485-momentary-regression.test.ts:15.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { buildDutyCycleFromSummary } from "@/lib/calculations/shared/duty-cycle-builder";

/** #502's reporter scenario, reused so both regressions pin the same shape. */
const SCENARIO = {
  totalLoadWatts: 1500,
  autonomyMinutes: 480,
  systemVoltage: 110,
  momentaryLoadWatts: 25000,
  momentaryDurationSeconds: 60,
  loadType: "dc" as const,
};

const BATTERY_TYPE = "vrla";
const TEMPERATURE_C = 25;
const DESIGN_MARGIN = 1.15;
/** `BATTERY_SPECS.vrla.agingFactor`, restated so a table edit fails this loudly. */
const VRLA_CHEMISTRY_AGING = 1.25;
/** A defensible engineering choice for a long-service or hot installation. */
const USER_AGING = 1.5;

const loads = buildDutyCycleFromSummary(SCENARIO);

function size(agingFactor?: number) {
  const result = calculateIEEE485BatterySize(
    loads,
    BATTERY_TYPE,
    TEMPERATURE_C,
    DESIGN_MARGIN,
    SCENARIO.systemVoltage,
    agingFactor,
  );
  expect(result, "engine returned null for a valid duty cycle").not.toBeNull();
  return result!;
}

describe("IEEE 485 caller-supplied aging factor (#638)", () => {
  it("leaves the chemistry default untouched when no override is given", () => {
    // The five pre-existing call sites pass five arguments. This is the pin
    // that says their behaviour did not change.
    const base = size();
    expect(base.agingFactor).toBe(VRLA_CHEMISTRY_AGING);
    // EBATT-419 moved this pin 176 -> 198. NOT an aging-factor change: the
    // scenario's momentary pulse sits at t=479..480, so that period's
    // `timeToEnd` is 1 min and the sub-hour VRLA floor caps its Kt
    // 0.287 -> 0.1336. The 8-hour base period (timeToEnd 480) is untouched.
    // Ratified by ADR-016 (ruling l.i). #638's own subject — that the override
    // reaches the arithmetic — is asserted below and is unaffected.
    expect(base.requiredCellCapacity).toBe(198);
  });

  it("scales required capacity linearly with the caller's value", () => {
    const base = size();
    const overridden = size(USER_AGING);

    expect(overridden.agingFactor).toBe(USER_AGING);

    // Concrete pin: 137.443 Ah uncorrected × 1.0 temp × 1.15 margin, ceiled.
    //   1.25 -> 197.57 -> 198      1.5 -> 237.09 -> 238
    // EBATT-419 raised the uncorrected figure 122.289 -> 137.443 by flooring
    // the 1-minute momentary period's Kt (see the note on the pin above), so
    // both ends of the linear relationship move together. The relationship
    // itself — the subject of #638 — is unchanged and is re-derived below.
    expect(base.requiredCellCapacity).toBe(198);
    expect(overridden.requiredCellCapacity).toBe(238);

    // Derived independently from the engine's own uncorrected figure, so the
    // relationship is asserted rather than two memorised constants. NOTE: this
    // must NOT be derived from `base.requiredCellCapacity`, which is already
    // ceiled — ceil(ceil(176)/1.25 × 1.5) gives 212, not 211.
    for (const [aging, actual] of [
      [VRLA_CHEMISTRY_AGING, base.requiredCellCapacity],
      [USER_AGING, overridden.requiredCellCapacity],
    ] as const) {
      expect(actual).toBe(
        Math.ceil(
          base.uncorrectedCellSize * base.temperatureFactor * aging * DESIGN_MARGIN,
        ),
      );
    }

    // And the defect itself: the override must not collapse back to the default.
    expect(
      overridden.requiredCellCapacity,
      "a user's aging factor was silently replaced by the chemistry default (#638)",
    ).toBeGreaterThan(base.requiredCellCapacity);
  });

  it("characterises the undersize the old behaviour produced", () => {
    // 1.25 where the engineer asked for 1.5 is a 16.7% shortfall against what
    // they specified — the concrete harm, pinned so it cannot silently return.
    const base = size();
    const overridden = size(USER_AGING);
    const shortfall =
      (overridden.requiredCellCapacity - base.requiredCellCapacity) /
      overridden.requiredCellCapacity;
    expect(shortfall).toBeGreaterThan(0.16);
    expect(shortfall).toBeLessThan(0.17);
  });

});
