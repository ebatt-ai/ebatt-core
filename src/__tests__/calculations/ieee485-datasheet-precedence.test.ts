/**
 * EBATT-455 (P23c) Sprint 2 — datasheet-tier precedence and disclosure.
 *
 * Pins every branch of SPEC §2.4 (the `clamped-*` ruling) and §4.4 (the
 * `DATASHEET_KT_NOTE` wording) BEFORE Sprint 3 wires a real caller. Sprint 1
 * already shipped the mechanism inert — no production caller supplies a
 * curve yet — so nothing here moves a customer-visible number.
 *
 * (1) Every `DatasheetCurve` below is a HAND-WRITTEN LITERAL, never read back
 *     from `deriveDatasheetCurve` — the falsifiable-by-construction
 *     convention `ieee485-characterization-matrix.test.ts:20-24` holds this
 *     suite family to. A fixture computed from the code under test cannot
 *     fail.
 * (2) `resolveKtAt` and `KtSource` are engine-internal
 *     (`engine-ieee485.ts:122`, `:204`) and deliberately NOT exported — P24
 *     owns the customer-facing typed provenance label. This suite asserts
 *     the tier through the compliance-notes channel and `getKtFactor`'s
 *     returned number, the same proxy
 *     `ieee485-floor-notice-surface-guard.test.ts:622-655` uses.
 * (3) `deriveDatasheetCurve` refuses without a 480-minute anchor row and sets
 *     `maxMinutes = Math.max(...durations)` over a map that necessarily
 *     contains 480, so `measuredRange.maxMinutes >= 480` for every
 *     producible curve. `clamped-long` therefore implies `t > 480`, where
 *     `ENVELOPE_BAND_MAX_MINUTES` (480) has already ended — the envelope
 *     cannot govern a `clamped-long` yield, only the shipped table can.
 * (4) Expected `Kt` values are hand-derived from the shipped VRLA table
 *     (`kt-factors.ts:16-28`) and the monotone-repaired aggregate envelope
 *     (`kt-class-envelope-resolve.ts:103-149`):
 *       table:    30:0.711  120:0.908  480:1.0
 *       envelope: 30:0.2955 120:0.6857 480:1.0  (repaired running min from
 *       the long end down; the two raw inversions at 10->15 and 45->60 are
 *       what the repair removes and do not affect these three durations).
 */
import { describe, it, expect, vi } from "vitest";

// The modules under test carry `import 'server-only'`, which throws outside
// a react-server condition. MUST precede every subject import.
// Precedent: ieee485-floor-notice-surface-guard.test.ts:44.
vi.mock("server-only", () => ({}));

import {
  calculateIEEE485BatterySize,
  getKtFactor,
} from "@/lib/calculations/server/engine-ieee485";
import { DATASHEET_KT_NOTE } from "@/lib/calculations/server/tables/kt-datasheet-resolve";
import { SUB_HOUR_FLOOR_NOTE } from "@/lib/calculations/server/tables/kt-floor-lead-acid";
import { LONG_END_CLAMP_NOTE } from "@/lib/calculations/server/tables/kt-long-end-clamp";
import type { DatasheetCurve } from "@/lib/calculations/server/tables/kt-datasheet-derive";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";

/**
 * Bound BELOW the shipped table at 120 min (0.7 < 0.908) → the datasheet
 * tier bites. Shaped exactly as `deriveDatasheetCurve` would emit: anchor
 * 480 present at fraction 1.0, `measuredRange` = the min/max of the
 * `fractions` keys, `pointCount` = key count.
 */
const CURVE_BITES: DatasheetCurve = {
  endVoltageVpc: 1.85,
  anchorMinutes: 480,
  fractions: { 90: 0.6, 120: 0.7, 480: 1 },
  measuredRange: { minMinutes: 90, maxMinutes: 480 },
  pointCount: 3,
};

/** Bound ABOVE the shipped table at 120 min (0.95 > 0.908) → `capNotLift` rejects it. */
const CURVE_ABOVE_TABLE: DatasheetCurve = {
  endVoltageVpc: 1.85,
  anchorMinutes: 480,
  fractions: { 90: 0.92, 120: 0.95, 480: 1 },
  measuredRange: { minMinutes: 90, maxMinutes: 480 },
  pointCount: 3,
};

/**
 * One continuous DC load of `powerKw` held for `durationMinutes` starting at
 * `startTime`. `power` is in KILOWATTS (`convertLoadToDCCurrent` multiplies
 * by 1000) — `current` is display-only, the engine recomputes it from `power`.
 */
function makeLoad(
  durationMinutes: number,
  powerKw = 0.5,
  id = 1,
  startTime = 0,
): LoadStep {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: (powerKw * 1000) / 48,
    startTime,
    endTime: startTime + durationMinutes,
    duration: durationMinutes,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `Load ${id}: ${powerKw} kW for ${durationMinutes} min from t=${startTime}`,
  };
}

/** VRLA sizing at 48 V, 25 °C, 1.15 design margin, `curve` as the engine's 10th positional argument. */
function sizeVrla(loads: LoadStep[], curve?: DatasheetCurve): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    loads,
    "vrla",
    25,
    1.15,
    48,
    undefined,
    undefined,
    undefined,
    "no-model",
    curve,
  );
  expect(r, "engine returned null").not.toBeNull();
  return r!;
}

/**
 * EBATT-724 / DV-13 (A1, operator-approved at the sprint-1 frozen-path park):
 * a supplied curve now names its end voltage in `capacityRatingBasis`, so these
 * three cases compare both results with that ONE key removed. Every
 * pre-existing key stays deep-equal — no pinned value is edited.
 */
function expectSameExceptBasis(a: IEEE485Result, b: IEEE485Result): void {
  const { capacityRatingBasis: _a, ...aRest } = a;
  const { capacityRatingBasis: _b, ...bRest } = b;
  expect(aRest).toEqual(bRest);
}

/** The basis a supplied curve contributes when no voltage window was evaluated. */
const CURVE_BASIS_AT_185 = {
  rateHours: 8,
  refTempC: 25,
  endCellVoltage: 1.85,
  endVoltageAppliedToCapacity: false,
} as const;

describe("EBATT-455 (P23c) Sprint 2 — datasheet-tier precedence and disclosure", () => {
  it("S2-1: a curve whose bound is below the table value governs — ktSource datasheet, floored true", () => {
    expect(getKtFactor("vrla", 120, undefined, CURVE_BITES)).toBeCloseTo(0.7, 10);
    const r = sizeVrla([makeLoad(120)], CURVE_BITES);
    expect(r.subHourFloorApplied).toBe(false);
    expect(r.datasheetKtApplied).toBe(true);
    expect(r.complianceNotes).toContain(DATASHEET_KT_NOTE);
    expect(r.complianceNotes).not.toContain(SUB_HOUR_FLOOR_NOTE);
    // EBATT-782: retyped, not imported.
    expect(r.complianceNotes[1]).toBe(
      "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from this product's own measured datasheet discharge curve (VRLA).",
    );
  });

  it("S2-2: a curve whose bound is above the table value is rejected by capNotLift — ktSource table, floored false", () => {
    expect(getKtFactor("vrla", 120, undefined, CURVE_ABOVE_TABLE)).toBeCloseTo(
      0.908,
      10,
    );
    const r = sizeVrla([makeLoad(120)], CURVE_ABOVE_TABLE);
    expect(r.subHourFloorApplied).toBe(false);
    expect(r.complianceNotes).not.toContain(DATASHEET_KT_NOTE);
    expect(r.complianceNotes).not.toContain(SUB_HOUR_FLOOR_NOTE);
    expect(r.complianceNotes[1]).toBe(
      "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from the generic per-chemistry table, whose source is not recorded (VRLA).",
    );
  });

  it("S2-3 (corrected, C-2): a rejected datasheet bound yields the TABLE value, not the envelope — the tier does not fall through", () => {
    // The spec's literal wording ("above the table but below the envelope")
    // is an EMPTY SET: the monotone-repaired envelope is <= the shipped
    // table at every duration in the band (0.6857 vs 0.908 at 120 min — see
    // the file docblock). The realizable and load-bearing property is that
    // TIER 1 returns unconditionally once `basis === "measured"`
    // (engine-ieee485.ts:139-149): a rejected bound never falls through to
    // the envelope, it falls through to the TABLE.
    const rejectedBoundResult = getKtFactor("vrla", 120, undefined, CURVE_ABOVE_TABLE);
    const noModelResult = getKtFactor("vrla", 120, undefined);
    expect(rejectedBoundResult).toBeCloseTo(0.908, 10);
    expect(noModelResult).toBeCloseTo(0.6857, 10);
    expect(rejectedBoundResult).not.toBeCloseTo(noModelResult, 10);
  });

  it("S2-4: below measuredRange.minMinutes, the datasheet tier yields to the envelope (clamped-short)", () => {
    const withCurve = getKtFactor("vrla", 30, undefined, CURVE_BITES);
    const withoutCurve = getKtFactor("vrla", 30, undefined);
    expect(withCurve).toBeCloseTo(0.2955, 10);
    expect(withCurve).toBe(withoutCurve);

    const rWith = sizeVrla([makeLoad(30)], CURVE_BITES);
    const rWithout = sizeVrla([makeLoad(30)]);
    expectSameExceptBasis(rWith, rWithout);
    expect(rWith.capacityRatingBasis).toEqual(CURVE_BASIS_AT_185);
    expect(rWithout.capacityRatingBasis?.endCellVoltage).toBeNull();
    expect(rWith.complianceNotes).toContain(SUB_HOUR_FLOOR_NOTE);
    expect(rWith.complianceNotes).not.toContain(DATASHEET_KT_NOTE);
  });

  it("S2-5 (refined, C-3): above measuredRange.maxMinutes, the datasheet tier yields to the shipped table, not the envelope", () => {
    // `deriveDatasheetCurve` requires the 480-minute anchor row, so
    // `measuredRange.maxMinutes >= 480` for every producible curve —
    // `clamped-long` therefore implies `t > 480`, past
    // `ENVELOPE_BAND_MAX_MINUTES` (480), where the envelope band has already
    // ended. `resolveKtAt`'s tier 2/3 falls to the shipped table here, NOT
    // the envelope — asserting `ktSource === "envelope"` for this case would
    // be a red test against correct code.
    const withCurve = getKtFactor("vrla", 600, undefined, CURVE_BITES);
    const withoutCurve = getKtFactor("vrla", 600, undefined);
    expect(withCurve).toBeCloseTo(1.0, 10);
    expect(withCurve).toBe(withoutCurve);

    const rWith = sizeVrla([makeLoad(600)], CURVE_BITES);
    const rWithout = sizeVrla([makeLoad(600)]);
    expectSameExceptBasis(rWith, rWithout);
    expect(rWith.capacityRatingBasis).toEqual(CURVE_BASIS_AT_185);
    expect(rWithout.capacityRatingBasis?.endCellVoltage).toBeNull();
    expect(rWith.complianceNotes).toContain(LONG_END_CLAMP_NOTE);
    expect(rWith.complianceNotes).not.toContain(DATASHEET_KT_NOTE);
    expect(rWith.complianceNotes).not.toContain(SUB_HOUR_FLOOR_NOTE);
  });

  it("S2-6: a datasheet-governed result carries DATASHEET_KT_NOTE and not SUB_HOUR_FLOOR_NOTE", () => {
    const r = sizeVrla([makeLoad(120)], CURVE_BITES);
    expect(r.complianceNotes).toContain(DATASHEET_KT_NOTE);
    expect(r.complianceNotes).not.toContain(SUB_HOUR_FLOOR_NOTE);
  });

  it("S2-7: an envelope-governed result (no curve) carries SUB_HOUR_FLOOR_NOTE and not DATASHEET_KT_NOTE", () => {
    const r = sizeVrla([makeLoad(30)]);
    expect(r.complianceNotes).toContain(SUB_HOUR_FLOOR_NOTE);
    expect(r.complianceNotes).not.toContain(DATASHEET_KT_NOTE);
  });

  it("S2-8 (shape corrected, C-5): a two-period INCREASING duty cycle carries both disclosures, correctly ordered", () => {
    // A DECREASING cycle would settle S* = 1 and zero the later period,
    // collapsing the two-tier mix (plan C-5). This ramp-up shape keeps
    // section 2 governing: period 1's section-scoped t-to-end is 120 min
    // (inside CURVE_BITES' measured span [90,480] -> datasheet tier), and
    // period 2's is 30 min (clamped-short -> yields to the envelope). Hand
    // walked: section 1 totals ~26 Ah (period 1 alone at t=90); section 2
    // totals ~735 Ah (period 1 at t=120, ~30 Ah, plus period 2's much larger
    // step at t=30 through the envelope's 0.2955, ~705 Ah) — section 2 wins.
    const loads = [makeLoad(120, 0.5, 1, 0), makeLoad(30, 20, 2, 90)];
    const r = sizeVrla(loads, CURVE_BITES);

    expect(r.worstCasePeriod).toBe(2);
    expect(r.complianceNotes).toContain(SUB_HOUR_FLOOR_NOTE);
    expect(r.complianceNotes).toContain(DATASHEET_KT_NOTE);
    // §5 Sprint 1 ordering invariant (engine-ieee485.ts:555-560).
    expect(r.complianceNotes.indexOf(SUB_HOUR_FLOOR_NOTE)).toBeLessThan(
      r.complianceNotes.indexOf(DATASHEET_KT_NOTE),
    );
    if (r.complianceNotes.includes(LONG_END_CLAMP_NOTE)) {
      expect(r.complianceNotes.indexOf(LONG_END_CLAMP_NOTE)).toBeGreaterThan(
        r.complianceNotes.indexOf(DATASHEET_KT_NOTE),
      );
    }
    // EBATT-782 (operator amendment 3): the Kt note names every tier the
    // governing section used, in tier order. Period 1 sizes on the datasheet
    // curve (0.7 < 0.908) and period 2 on the envelope (30 min is outside the
    // curve's measured span), so the table is not named.
    expect(r.complianceNotes[1]).toBe(
      "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from this product's own measured datasheet discharge curve and the conservative class envelope derived from the measured discharge series in the eBatt catalogue, each for some periods of the governing section (VRLA).",
    );
  });

  it("S2-9: DATASHEET_KT_NOTE satisfies all four wording constraints (spec §4.4)", () => {
    // C-4 trap: the banned phrase is the LONG form below. The shipped note
    // deliberately contains the SHORTER "conservative envelope over the
    // catalogue population" in order to DISCLAIM the envelope — asserting
    // against that short form would fail against correct code.
    expect(DATASHEET_KT_NOTE).not.toContain(
      "conservative envelope over the measured manufacturer catalogue",
    );
    expect(DATASHEET_KT_NOTE).toContain("governing section");
    expect(DATASHEET_KT_NOTE).toContain("t-to-section-end");
    // EBATT-396/#502 (ieee485-floor-notice-surface-guard.test.ts:384, :391).
    expect(DATASHEET_KT_NOTE).not.toContain("to the end of discharge");
    expect(DATASHEET_KT_NOTE).not.toContain("duty cycles under 60 minutes");
    expect(
      DATASHEET_KT_NOTE.startsWith("Conservative envelope bound applied:"),
    ).toBe(false);
    expect(DATASHEET_KT_NOTE).not.toBe(SUB_HOUR_FLOOR_NOTE);
  });

  it("S2-10: the 480-minute production pin is unmoved by a supplied curve (spec §8.A RA-5 stop signal)", () => {
    // Reuses the exact 480-minute LoadStep literal from
    // ieee485-characterization-matrix.test.ts:52-65 rather than re-deriving
    // the current, so a re-derivation landing on a different value can never
    // move this pin for an unrelated reason. At t=480 CURVE_BITES resolves
    // `basis: "measured"` and `kt = 1.0` (exact anchor key); `capNotLift(1.0,
    // 1.0)` — strict `<` — returns the table value with `floored: false`, so
    // the curve is inert here by construction (spec §7.2).
    const load: LoadStep = {
      id: 1,
      type: "dc",
      power: 0.5,
      current: 10.416667,
      startTime: 0,
      endTime: 480,
      duration: 480,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: "Continuous 480 min load",
    };
    const rWithout = sizeVrla([load]);
    const rWith = sizeVrla([load], CURVE_BITES);
    expect(rWithout.requiredCellCapacity).toBe(120);
    expect(rWith.requiredCellCapacity).toBe(120);
    expectSameExceptBasis(rWith, rWithout);
    expect(rWith.capacityRatingBasis).toEqual(CURVE_BASIS_AT_185);
    expect(rWithout.capacityRatingBasis?.endCellVoltage).toBeNull();
  });
});
