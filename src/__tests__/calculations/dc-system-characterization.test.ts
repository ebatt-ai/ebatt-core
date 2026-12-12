/**
 * EBATT-407 (P01) — DCSC characterization pin + the cross-engine divergence.
 * THIS IS NOT A CORRECTNESS CLAIM. A characterization suite records what the
 * engine does TODAY so a later change shows up as a diff instead of a surprise.
 * Two behaviours were recorded here, not endorsed, and BOTH have since been
 * retired. The first — a LONGER discharge (60 → 60.1 min) requiring 3.686 %
 * LESS capacity — was DISCHARGED by ADR-017 (c.3) via EBATT-465, D12(a): the
 * step table became a piecewise-linear curve and :137-145 below now proves the
 * opposite, that the longer duty requires MORE. The second — no derating applied
 * between 20 °C and 25 °C, the DCSC analogue of spec §2.4 item 1 — was recorded
 * here until EBATT-462 Sprint 2 and CEASED TO EXIST: 20 °C now carries Table 1's
 * printed 1.056 (IEEE485-SOURCES.md:93), so the table does derate across that
 * step. The TEMP_ROWS pins below were re-pinned in that sprint under ADR-017
 * (:132-136) + ADR-018 (k) + the owner's Option B ruling 2026-09-02, per the
 * citation requirement this header states. SIBLING of
 * dc-system-golden.test.ts (the 430-row historical contract): never import
 * from, modify, or re-derive it (spec §2.5). P07 adjudicates which engine is
 * right; P09 changes these numbers CITING that ADR. Editing a value here
 * without the citation silently converts a detected regression into an accepted
 * one — the error mode this file exists to prevent.
 */
import { describe, it, expect, vi } from "vitest";

// Both engines carry `import 'server-only'` (dc-system/engine.ts:9,
// dc-system/tables.ts:8, engine-ieee485.ts:7), which throws outside a
// react-server condition. One mock covers all three; MUST precede the imports.
vi.mock("server-only", () => ({}));

import { computeDcSystemDemand, DcSystemEngineError } from "@/lib/calculations/server/dc-system/engine";
import { TEMPERATURE_TABLE_FLOOR_DEGREES_C } from "@/lib/calculations/server/dc-system/tables";
import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { DC_DOD_PRESETS, DC_TEMPERATURE_DEGREES_C } from "@/lib/calculations/shared/dc-system-schemas";
import type { DcSystemCalculationInput } from "@/lib/calculations/shared/dc-system-types";
import type { LoadStep } from "@/lib/calculations/shared/types";

/** The reported production case: 500 W continuous over 8 h on a 48 V bank. */
const DCSC_PRODUCTION_CASE: DcSystemCalculationInput = {
  nominalBatteryVoltage: 48, futureGrowthContingencyPercent: 0, designMarginPercent: 15,
  batteryTemperatureDegreesC: 25, depthOfDischargePercent: 75, rechargeRatePercent: 10,
  loads: [{ isContinuous: true, powerWatts: 500, durationMinutes: 480 }],
};

/**
 * The same physical system in IEEE 485 shape. Restated as a literal rather than
 * imported from ieee485-characterization.test.ts:42 — test-to-test imports are
 * not a pattern here and would couple two independent records. `power` is in
 * KILOWATTS: convertLoadToDCCurrent multiplies by 1000 (engine-ieee485.ts:46),
 * so a 500 W load is `0.5`. Do not "fix" this.
 */
const PRODUCTION_LOAD: LoadStep = {
  id: 1, type: "dc", power: 0.5, current: 10.416667, startTime: 0, endTime: 480,
  duration: 480, powerFactor: 1, inverterEfficiency: 1,
  description: "Continuous load (full autonomy)",
};

/** One production-case variation; `durationMinutes` overrides the single load. */
function dcsc(overrides: Partial<DcSystemCalculationInput> & { durationMinutes?: number } = {}) {
  const { durationMinutes, ...rest } = overrides;
  const loads = [{ isContinuous: true, powerWatts: 500, durationMinutes: durationMinutes ?? 480 }];
  return computeDcSystemDemand({ ...DCSC_PRODUCTION_CASE, ...rest, loads });
}

/** The typed code from a throwing call; fails loudly if the call does not throw. */
function codeOf(call: () => unknown): string {
  try {
    call();
  } catch (err) { return (err as DcSystemEngineError).code; }
  throw new Error("expected the call to throw a DcSystemEngineError, but it returned");
}

describe("computeDcSystemDemand — production case (500 W / 480 min / 48 V / 25 °C)", () => {
  it("pins all nine DcSystemNumericOutputs fields", () => {
    const r = computeDcSystemDemand(DCSC_PRODUCTION_CASE);
    expect(r.batteryAgingFactor).toBe(1.25);
    expect(r.capacityRatingFactor).toBe(1.1); // 480 min IS the top knot — unchanged by (c.3)
    expect(r.batteryTemperatureCorrectionFactor).toBe(1); // table entry [25, 1.0]
    expect(r.totalLoadWatts).toBe(500);
    expect(r.totalEnergyDemandWh).toBe(4000);
    expect(r.designEnergyDemandWh).toBe(4600); // 4000 × 1.15, exactly on the integer
    expect(r.optimumBatteryCapacityAh).toBe(175.69444444444446);
    expect(r.continuousLoadCurrentA).toBe(10.416666666666666);
    expect(r.optimumChargerContinuousRatingA).toBe(27.986111111111114);
    expect(r.optimumBatteryCapacityAh.toFixed(1)).toBe("175.7"); // as displayed
  });
});

/**
 * Duration is now a PIECEWISE-LINEAR curve over CAPACITY_RATING_KNOTS
 * (tables.ts:92-102, function at :192), so capacity is CONTINUOUS in duration —
 * it is no longer the `<=` step function this block described, and the anchor
 * rows are unchanged by the flip. Corrected under ADR-017 (c.3) via EBATT-465,
 * D12(a): the old wording, and its already-stale tables.ts:98-107 anchor,
 * survived Sprint 3 and are removed here (Sprint 4).
 *
 * Two rows still carry IEEE-754 artifacts worth naming, and they are the reason
 * the doubles below look wrong: 180 min is exactly 71.875 in decimal arithmetic
 * but the engine returns 71.87499999999999 (:120), and 60 min is a repeating
 * decimal (934.375 / 36) whose double ends …111, not …114 as the spec's table
 * states (:116). The doubles ship, so the doubles are what is pinned.
 *
 * RE-PINNED by EBATT-465 Sprint 3. Authority for every changed value:
 * ADR-017 (c.3) via EBATT-465, D12(a) — the owner's ruling of 2026-09-03
 * anchoring the 1.1 knot at 480 min and holding it flat to the domain ceiling.
 *
 * The four ANCHOR rows (60, 120, 180, 480) are UNCHANGED: the curve passes
 * through the ported values exactly. What moved is the three former band-edge
 * successors — 60.1, 120.1 and 180.1 — which now interpolate instead of
 * dropping to the next band. Every capacity moves UPWARD; nothing desizes.
 *
 * 90 min is 1.275 exactly, not 1.2749999999999999 as the spec's GA-2 states —
 * a spec error, and the reason to take these doubles from a run rather than
 * from a document. The Ah column is taken from a real engine run, never
 * transcribed: it carries the IEEE-754 artifacts the header above names.
 */
const BAND_ROWS: [number, number, number][] = [
  [60, 1.3, 25.95486111111111],
  [60.1, 1.2999166666666666, 25.996452666859568],
  [120, 1.25, 49.91319444444444],
  [120.1, 1.2499166666666666, 49.9514584538966],
  [180, 1.2, 71.87499999999999],
  [180.1, 1.1999666666666666, 71.91293291859566],
  [480, 1.1, 175.69444444444446],
];
describe("computeDcSystemDemand — duration curve boundaries", () => {
  it.each(BAND_ROWS)("%s min → factor %s, %s Ah", (minutes, factor, ah) => {
    const r = dcsc({ durationMinutes: minutes });
    expect(r.capacityRatingFactor).toBe(factor);
    expect(r.optimumBatteryCapacityAh).toBe(ah);
  });

  // ADR-017 (c.3) DISCHARGED by EBATT-465. P07 finding (c) — recorded here as a
  // defect at every band edge, worst 8.282 % at 180 → 180.1 — is gone, and this
  // test is the file's own proof: the assertion below used to read
  // `toBeLessThan` with a 3.6858974358974153 % drop pinned to 10 dp. The
  // percentage pin is NOT re-pinned to a new magic number: it measured a cliff
  // that no longer exists, and monotonicity is the property the ruling requires.
  it.each([
    [60, 60.1],
    [120, 120.1],
    [180, 180.1],
  ])("requires MORE capacity for the LONGER %s → %s min discharge", (shorter, longer) => {
    const atShorter = dcsc({ durationMinutes: shorter }).optimumBatteryCapacityAh;
    const atLonger = dcsc({ durationMinutes: longer }).optimumBatteryCapacityAh;
    expect(atLonger).toBeGreaterThan(atShorter);
  });
});

/** Capacity scales as 1 / depth; DC_DOD_PRESETS itself carries no factors. */
const DOD_ROWS: [string, number, number][] = [
  ["Deep", 95, 138.70614035087723],
  ["Optimum", 85, 155.0245098039216],
  ["Shallow", 75, 175.69444444444446],
];
describe("computeDcSystemDemand — DoD presets @ 480 min", () => {
  it("covers exactly the shipped presets", () => {
    expect(DOD_ROWS.map((r) => [r[0], r[1]])).toEqual(DC_DOD_PRESETS.map((p) => [p.description, p.depthPercent]));
  });

  it.each(DOD_ROWS)("%s (%s %%) → %s Ah", (_name, depth, ah) => {
    expect(dcsc({ depthOfDischargePercent: depth }).optimumBatteryCapacityAh).toBe(ah);
  });
});

/**
 * RE-PINNED by EBATT-462 Sprint 2, CITING its authority as this file's header requires:
 * ADR-017 :132-136 (the DCSC table ruled wrong against IEEE 485-2020 Table 1) + ADR-018
 * ruling (k) for the two sub-floor rows + the owner's Option B ruling 2026-09-02, which
 * widened the correction from the 20 °C row alone to all six rows at or below 20 °C
 * (the narrower scope is provably non-monotone — spec §2.5).
 *
 * SIX rows change. Five RISE; -5 °C FALLS 5.11 %, on 100 of the 430 golden fixtures —
 * the one row that reduces conservatism, because 1.37 had no normative basis and Table 1
 * stops at 4.4 °C → 1.300. Its disclosure SHIPPED in Sprint 3 and is pinned by case 10
 * below: the engine emits one warning at -5 and 0 °C and an empty array at the other seven.
 * 25 °C is unchanged: it was already correct.
 *
 * RE-PINNED AGAIN by EBATT-489: 30/35 °C are HELD at 1.0 by the owner's ruling of
 * 2026-09-12, on IEEE 485-2020 §6.3.2 (IEEE485-SOURCES.md:141-145) — above rated
 * temperature it is "a conservative practice to select a cell size to match the required
 * capacity at the standard temperature". Their Ah pins are NOT recomputed: only the
 * temperature varies across these rows, and multiplying by the exact double 1.0 is
 * lossless, so both land BIT-IDENTICALLY on the 25 °C row's pin below. Dividing the old
 * pins by 0.97 / 0.95 instead yields 175.69444444444449 — three ULP high, and `toBe` fails.
 *
 * Float-exact `toBe` pins: the last digits are IEEE-754 artefacts of the engine's
 * multiplication order (engine.ts:88-91), not decimal arithmetic. All nine were confirmed
 * against an actual run. A value "corrected" to match a hand calculation defeats the pin.
 */
const TEMP_ROWS: [number, number, number][] = [
  [-5, 1.3, 228.40277777777777], // was 1.37 / 240.70138888888894 — clamped to Table 1's floor, -5.11 %
  [0, 1.3, 228.40277777777777], // was 1.28 / 224.8888888888889 — clamped to Table 1's floor
  [5, 1.29, 226.64583333333337], // was 1.19 / 209.0763888888889 — interpolated, IEEE485-SOURCES.md:85/:86
  [10, 1.19, 209.0763888888889], // was 1.12 / 196.77777777777783 — printed row, :87
  [15, 1.12, 196.77777777777783], // was 1.03 / 180.9652777777778 — interpolated, :88/:89
  [20, 1.056, 185.53333333333336], // was 1.0 / 175.69444444444446 — printed row, :93, NOT rounded to 1.06
  [25, 1.0, 175.69444444444446], // unchanged — printed row, :102, already correct
  [30, 1.0, 175.69444444444446], // was 0.97 / 170.42361111111114 — HELD at 1.0 (EBATT-489). Ah copied
  //                                from the 25 °C row above, bit-identical by construction, NOT divided
  [35, 1.0, 175.69444444444446], // was 0.95 / 166.90972222222226 — HELD at 1.0, as :30 above
];
describe("computeDcSystemDemand — temperature grid @ 480 min", () => {
  it("covers exactly the nine tabulated temperatures", () => {
    expect(TEMP_ROWS.map((row) => row[0])).toEqual([...DC_TEMPERATURE_DEGREES_C]);
  });

  it.each(TEMP_ROWS)("%s °C → factor %s, %s Ah", (degrees, factor, ah) => {
    const r = dcsc({ batteryTemperatureDegreesC: degrees });
    expect(r.batteryTemperatureCorrectionFactor).toBe(factor);
    expect(r.optimumBatteryCapacityAh).toBe(ah);
  });

  // Case 10 (spec §5 Sprint 3 case 9) — the disclosure end-to-end through the engine.
  // Driven off TEMP_ROWS, not a literal list, so it cannot silently cover fewer than the
  // nine tabulated keys (the "covers exactly the nine" case above pins that set).
  it.each(TEMP_ROWS)("%s °C → the sub-floor clamp is disclosed on the engine result", (degrees) => {
    const r = dcsc({ batteryTemperatureDegreesC: degrees });
    if (degrees < TEMPERATURE_TABLE_FLOOR_DEGREES_C) {
      // -5 and 0 °C: the factor above is clamped to Table 1's floor, which REDUCES
      // required capacity at -5 °C. Shipping that without the disclosure would be
      // strictly worse than shipping neither (spec §5.0-D).
      expect(r.warnings).toHaveLength(1);
      expect(r.warnings[0]).toContain(`${degrees} °C`);
      expect(r.warnings[0]).toContain(String(TEMPERATURE_TABLE_FLOOR_DEGREES_C));
    } else {
      // `toEqual([])`, deliberately, NOT toBeFalsy() or .length === 0: an absent safety
      // channel and an empty one must not look alike (spec §4.3, the safety contract).
      // If `warnings` ever goes missing from the result entirely, this fails loudly.
      expect(r.warnings).toEqual([]);
    }
  });
});

// Called directly to pin the engine's own guards — Zod rejects the last two
// upstream (dc-system-schemas.ts:24,34-38) — as dc-system-engine.test.ts does.
const ERROR_ROWS: [string, () => unknown, string][] = [
  ["no load is continuous (engine.ts:38-41)",
    () => computeDcSystemDemand({ ...DCSC_PRODUCTION_CASE,
      loads: [{ isContinuous: false, powerWatts: 500, durationMinutes: 480 }] }),
    "no_continuous_load"],
  ["22 °C is not tabulated (tables.ts:84-93)",
    () => dcsc({ batteryTemperatureDegreesC: 22 }), "temperature_not_tabulated"],
  ["100,000 min is past the last band (tables.ts:98-107)",
    () => dcsc({ durationMinutes: 100_000 }), "duration_out_of_range"],
];

describe("computeDcSystemDemand — typed error paths", () => {
  it.each(ERROR_ROWS)("throws DcSystemEngineError when %s", (_desc, call, code) => {
    expect(call).toThrow(DcSystemEngineError);
    expect(codeOf(call)).toBe(code);
  });
});

/**
 * The headline number of the program: the two engines size the SAME system
 * differently. DCSC divides by depth of discharge (÷0.75) and multiplies by a
 * duration-band factor (×1.10) IEEE 485 has no analogue for; nothing else
 * differs, which is why the raw ratio is a clean product of two constants. The
 * two ratios below differ ONLY because of Math.ceil on the IEEE 485 side
 * (119.79166666666664 → 120) — one finding, not two. This suite asserts the
 * gap; it does NOT assert which engine is right, which is P07's call.
 */
describe("cross-engine divergence — DCSC vs IEEE 485, same physical system", () => {
  const ieee = calculateIEEE485BatterySize([PRODUCTION_LOAD], "vrla", 25, 1.15, 48);
  const dcscAh = computeDcSystemDemand(DCSC_PRODUCTION_CASE).optimumBatteryCapacityAh;
  const rawIeee = () =>
    ieee!.uncorrectedCellSize * ieee!.temperatureFactor * ieee!.agingFactor * ieee!.designMargin;

  it("pins the IEEE 485 side of the comparison", () => {
    expect(ieee, "engine returned null for a valid duty cycle").not.toBeNull();
    expect(ieee!.uncorrectedCellSize).toBe(83.33333333333333);
    expect(rawIeee()).toBe(119.79166666666664);
    expect(ieee!.requiredCellCapacity).toBe(120); // Math.ceil of the raw value
  });

  it("diverges by (1 / 0.75) × 1.10 raw, and +46.4 % against the ceiled number", () => {
    // Observed 1.466666666666667; the expression is 1.4666666666666668 — a
    // last-bit difference (2.2e-16), so toBe would fail and toBeCloseTo is right.
    expect(dcscAh / rawIeee()).toBeCloseTo((1 / 0.75) * 1.1, 12);
    // What a customer actually sees: 175.694… Ah against the headline 120 Ah.
    expect(dcscAh / ieee!.requiredCellCapacity).toBeCloseTo(1.4641203703703705, 10);
  });
});
