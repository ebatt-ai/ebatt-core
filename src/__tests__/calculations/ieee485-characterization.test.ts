/**
 * EBATT-407 (program item P01) — IEEE 485 characterization pin, production case.
 *
 * THIS IS NOT A CORRECTNESS CLAIM. A characterization suite records what the
 * engine does TODAY so a later change shows up as a diff instead of a surprise.
 * Several values pinned below are behaviours this program has already flagged as
 * wrong — spec §2.4 item 1 (no derating above 25 °C) and item 3 (`maxDOD` and
 * `peukertN` are declared per chemistry and never read by the sizing
 * arithmetic). They are pinned as current behaviour, not endorsed. Item 4
 * (`energyCapacity` was derived from the pre-ceiling capacity, so it rounded
 * down) was fixed by #709: the field now derives from the ceiled capacity, and
 * the pins below assert the corrected value.
 *
 * Program item P09 is the item that changes these numbers, and it must do so
 * citing the adjudicating ADR from P07. Editing a value here without that
 * citation is the error mode this file exists to prevent: it silently converts a
 * detected regression into an accepted one. The errors are already disclosed to
 * customers — see the accuracy notice in
 * `src/lib/calculations/shared/constants-public.ts` (#703), rendered on the
 * calculator and in the paid PDF.
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'` (engine-ieee485.ts:7), which throws
// outside a react-server condition. MUST precede the engine import.
// Precedent: ieee485-aging-factor-regression.test.ts:21.
vi.mock("server-only", () => ({}));

import {
  buildDutyCyclePeriods,
  calculateIEEE485BatterySize,
  getKtFactor,
  getTemperatureFactor,
  convertLoadToDCCurrent,
} from "@/lib/calculations/server/engine-ieee485";
import type {
  IEEE485BatteryType,
  LoadStep,
} from "@/lib/calculations/shared/types";
// EBATT-419: assert the ONE shared constant, never a duplicated string literal —
// a copy here would pass while the shipped note said something else.
import { SUB_HOUR_FLOOR_NOTE } from "@/lib/calculations/server/tables/kt-floor-lead-acid";
import { LONG_END_CLAMP_NOTE } from "@/lib/calculations/server/tables/kt-long-end-clamp";

/**
 * The reported production case: 500 W continuous over 8 h on a 48 V VRLA bank.
 * `power` is in KILOWATTS — `convertLoadToDCCurrent` multiplies by 1000
 * (engine-ieee485.ts:46), so a 500 W load is `0.5`. Writing `power: 500` would
 * ask for 500 kW and yield 10416.66… A; do not "fix" this. `current` is
 * display-only — the engine recomputes it from `power`.
 */
const PRODUCTION_LOAD: LoadStep = {
  id: 1,
  type: "dc",
  power: 0.5,
  current: 10.416667,
  startTime: 0,
  endTime: 480,
  duration: 480,
  powerFactor: 1,
  inverterEfficiency: 1,
  description: "Continuous load (full autonomy)",
};

const SYSTEM_VOLTAGE = 48;
/** 500 W / 48 V, i.e. (0.5 kW × 1000) / 48. */
const PRODUCTION_DC_CURRENT = 10.416666666666666;
/** (10.4166… A × 480 min) / 60 / Kt(1.0). */
const PRODUCTION_UNCORRECTED_AH = 83.33333333333333;

/**
 * EBATT-432 Sprint 2 — the chemistry drift this program is making impossible.
 * The double cast is what lets the pin below compile both BEFORE Sprint 3 (the
 * engine parameters are `string`) and AFTER it (they are `IEEE485BatteryType`),
 * so the recorded value survives the type change unedited and only Sprint 4's
 * BEHAVIOUR change shows up as a diff. Declared locally on purpose: the
 * identically-shaped seam in `ieee485-chemistry-drift.test.ts:79` is not
 * exported, and coupling two characterization suites would defeat both.
 */
const drifted = (raw: string) => raw as unknown as IEEE485BatteryType;

function sizeProductionCase() {
  const r = calculateIEEE485BatterySize(
    [PRODUCTION_LOAD],
    "vrla",
    25,
    1.15,
    SYSTEM_VOLTAGE,
  );
  expect(r, "engine returned null for a valid duty cycle").not.toBeNull();
  return r!;
}

describe("IEEE 485 engine — production case, characterized field for field", () => {
  it("reproduces every field of IEEE485Result for 500 W / 8 h / 48 V VRLA", () => {
    const r = sizeProductionCase();

    // Duty cycle: time points {0, 480} → exactly one period.
    expect(r.periods).toHaveLength(1);
    expect(r.periods[0].Kt).toBe(1.0);
    expect(r.periods[0].timeToEnd).toBe(480);
    expect(r.worstCasePeriod).toBe(1);
    expect(r.worstCaseKt).toBe(1.0);

    // Sizing chain.
    expect(r.uncorrectedCellSize).toBeCloseTo(PRODUCTION_UNCORRECTED_AH, 10);
    expect(r.maxCumulativeCellSize).toBeCloseTo(PRODUCTION_UNCORRECTED_AH, 10);
    expect(r.temperatureFactor).toBe(1.0);
    expect(r.agingFactor).toBe(1.25); // BATTERY_SPECS.vrla.agingFactor
    expect(r.designMargin).toBe(1.15);
    expect(r.requiredCellCapacity).toBe(120);
    expect(r.stringCapacity).toBe(120);
    expect(r.cellsInSeries).toBe(24); // ceil(48 / CELL_VOLTAGES.vrla 2.0)
    expect(r.energyCapacity).toBe(5.8); // #709: 120 Ah × 48 V / 1000 = 5.76 → 5.8

    // Load analytics.
    expect(r.peakCurrent).toBeCloseTo(PRODUCTION_DC_CURRENT, 10);
    expect(r.avgCurrent).toBeCloseTo(PRODUCTION_DC_CURRENT, 10);
    expect(r.peakToAverageRatio).toBe(1);
    expect(r.totalDurationHours).toBe(8);

    // Declared-but-unused chemistry data, and the margin adjustment.
    expect(r.effectiveEfficiency).toBe(0.95); // never enters the sizing arithmetic
    expect(r.tempMarginAdjustment).toBe(1); // 1 + 0.05 × (|25 − 25| / 50)

    // Narrative output. Three notes, not four: the temperature note is emitted
    // only when `temperature !== 25` — a bare guard around a `complianceNotes.push`
    // in `calculateIEEE485BatterySize` (engine-ieee485.ts). Search for the
    // condition, not a line number: earlier revisions of this comment cited a
    // `buildNarrative` function that does not exist anywhere in the source, and a
    // line reference would have decayed the same way.
    //
    // EBATT-424 A7 (operative): arity (3), ordering (method → Kt provenance →
    // design margin), the `toEqual` on the WHOLE array, and the
    // `subHourFloorApplied` branch are the load-bearing properties. The expected
    // STRING LITERALS are not — Sprint 3 updated them in place because A4 and
    // §3.4 require the engine to stop emitting the previous two. Do NOT downgrade
    // this to `toContain`, `arrayContaining`, a `.length` check or a regex.
    expect(r.warnings).toEqual([]);
    expect(r.complianceNotes).toEqual([
      "Method: IEEE Std 485-2020 §6 duty-cycle method.",
      "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from the generic per-chemistry table, whose source is not recorded (VRLA).",
      "Design margin of 15% applied per §6.3.3.",
    ]);
  });

  it("sizes the production case at exactly 120 Ah today", () => {
    const r = sizeProductionCase();
    // Read back from the result rather than hard-coded, so a future failure
    // message names the direction and magnitude of the drift instead of
    // repeating today's constant back at the reader.
    const rawPreCeiling =
      r.uncorrectedCellSize * r.temperatureFactor * r.agingFactor * r.designMargin;
    expect(
      r.requiredCellCapacity,
      `pre-ceiling capacity was ${rawPreCeiling} Ah (119.79166666666664 when pinned)`,
    ).toBe(120);
  });

  it("achieves 69.4% depth of discharge, 0.6pp below VRLA's 70% rated maximum — EBATT-457 §2.3", () => {
    // `withdrawnAh` equals `PRODUCTION_UNCORRECTED_AH` here only because
    // `Kt === 1.0` for this pinned period — do not generalise the equality.
    const r = sizeProductionCase();
    const achievedDod = PRODUCTION_UNCORRECTED_AH / r.requiredCellCapacity;
    const ratedMaxDod = 0.7; // BATTERY_SPECS.vrla.maxDOD (a fraction, EBATT-440)

    // Exact rationals, not the spec's 6dp decimal literals (Sprint 1 §2.4).
    expect(achievedDod).toBeCloseTo(25 / 36, 9);
    expect(achievedDod).toBeCloseTo(0.6944, 4); // human-readable 69.4%
    expect(ratedMaxDod - achievedDod).toBeCloseTo(0.005556, 5); // 0.6pp margin
    expect(achievedDod).toBeLessThan(ratedMaxDod); // NO maxDOD warning fires
  });

  it("reports energyCapacity from the ceiled capacity: 120 Ah × 48 V → 5.8 kWh", () => {
    const r = sizeProductionCase();
    // #709. energyCapacity derives from the CEILED capacity: 120 × 48 / 1000 = 5.76 →
    // Math.round(57.599999999999994) / 10 = 5.8. Before #709 it read the pre-ceiling
    // 119.79166666666664 Ah and returned 5.7.
    expect(r.energyCapacity).toBe(5.8);
    expect(r.energyCapacity).toBe(Math.round((r.requiredCellCapacity * 48) / 100) / 10);
  });
});

describe("IEEE 485 engine — sub-function pins", () => {
  it("reads LoadStep.power as kilowatts", () => {
    // 0.5 kW / 48 V = 10.4166… A. If this ever returns 10416.66… the engine
    // started reading `power` as watts and every fixture in the suite is wrong.
    const amps = convertLoadToDCCurrent(PRODUCTION_LOAD, SYSTEM_VOLTAGE);
    expect(amps).toBeCloseTo(PRODUCTION_DC_CURRENT, 10);
  });

  it("returns the tabulated, clamped and floored Kt factors for VRLA", () => {
    expect(getKtFactor("vrla", 480)).toBe(1.0);
    // EBATT-419: sub-hour VRLA is now capped by the conservative envelope
    // bound, so these two return the bound rather than the catalogue table's
    // 0.287 (EBATT-424 A4 — the annex-table attribution was false). Both
    // sit below the floor table's 5-min short end, so both hit its low-end
    // clamp (D2) and return 0.1336 exactly. Ratified by ADR-016 (ruling l.i).
    expect(getKtFactor("vrla", 1)).toBe(0.1336);
    expect(getKtFactor("vrla", 0.5)).toBe(0.1336); // low-end clamp, then floored
    expect(getKtFactor("vrla", 10_000)).toBe(1.0); // high-end clamp
  });

  it("discloses the sub-hour floor on a 30-minute VRLA case, and only then", () => {
    // EBATT-419 claim/effect parity. The capacity rise and its disclosure must
    // ship together, so assert BOTH the flags and the note on one sub-hour case
    // and their absence on the 480-minute production case.
    //
    // This is the assertion that catches double-application. If the floor is
    // ever chained onto an already-floored Kt — `applySubHourFloor(t,
    // getKtFactor(t))` — the flags below go permanently false while the
    // capacity still rises, so the customer is silently given a floored number
    // with no disclosure. Every other test in this suite stays green in that
    // state; this one does not.
    const sub = calculateIEEE485BatterySize(
      [{ ...PRODUCTION_LOAD, endTime: 30, duration: 30 }],
      "vrla",
      25,
      1.15,
      SYSTEM_VOLTAGE,
    );
    expect(sub).not.toBeNull();
    expect(sub!.periods[0].ktFloorApplied).toBe(true);
    expect(sub!.subHourFloorApplied).toBe(true);
    expect(sub!.complianceNotes).toContain(SUB_HOUR_FLOOR_NOTE);

    const full = sizeProductionCase();
    expect(full.periods[0].ktFloorApplied).toBe(false);
    expect(full.subHourFloorApplied).toBe(false);
    expect(full.complianceNotes).not.toContain(SUB_HOUR_FLOOR_NOTE);
  });

  it("flags the long-end clamp on a 600-minute VRLA cycle, and discloses it (Sprint 3)", () => {
    // EBATT-445 / ADR-020 (m).3. The seam carries both new flags to the result
    // (Sprint 2) and the engine now emits the disclosure (Sprint 3 wires the
    // push). This is the assertion that would catch `resolveKtAt` being wired
    // at fewer than all three call sites, or the rescoping loop losing the
    // flag the way ktFloorApplied's "false forever" hazard is described at
    // engine-ieee485.ts:42-52 — one flag over.
    const clamped = calculateIEEE485BatterySize(
      [{ ...PRODUCTION_LOAD, endTime: 600, duration: 600 }],
      "vrla",
      25,
      1.15,
      SYSTEM_VOLTAGE,
    );
    expect(clamped).not.toBeNull();
    expect(clamped!.periods[0].ktLongEndClampApplied).toBe(true);
    expect(clamped!.longEndClampApplied).toBe(true);
    expect(clamped!.complianceNotes).toContain(LONG_END_CLAMP_NOTE);
    expect(clamped!.complianceNotes).toHaveLength(4);

    const full = sizeProductionCase();
    expect(full.periods[0].ktLongEndClampApplied).toBe(false);
    expect(full.longEndClampApplied).toBe(false);
    expect(full.complianceNotes).not.toContain(LONG_END_CLAMP_NOTE);
  });

  it("throws from buildDutyCyclePeriods for a chemistry with no table (EBATT-432)", () => {
    // EBATT-432 (#715), FIXED in Sprint 4. Until then `getTableKtFactor` closed
    // with `if (!table) return 1.0;` and `buildDutyCyclePeriods` returned
    // normally carrying that Kt — a silent exported path, since it never touches
    // `BATTERY_SPECS`. 1.0 was the LEAST conservative of the five Kt values and
    // Kt is a divisor, so it yielded the smallest battery. That was the defect
    // this pin recorded (and never endorsed); Sprint 4 replaced the branch with
    // the named throw at engine-ieee485.ts:57-59, and this pin moved with it.
    //
    // Historical note kept deliberately: an earlier version of this pin claimed
    // the engine sized an unknown chemistry "as if it discharged at its full
    // rated capacity, and nothing on the result says so". That was false even
    // then — the entry door `calculateIEEE485BatterySize` dereferenced
    // `BATTERY_SPECS[batteryType]` unguarded and threw a `TypeError`, so no
    // result was produced for anything to say anything about.
    expect(() =>
      buildDutyCyclePeriods(
        [{ ...PRODUCTION_LOAD, endTime: 60, duration: 60 }],
        drifted("unknown-chemistry"),
        SYSTEM_VOLTAGE,
      ),
    ).toThrow(/no capacity rating factor table/);
    // The entry-door behaviour is not re-asserted here: it is already pinned in
    // `ieee485-chemistry-drift.test.ts` ("the entry door throws deliberately").
    // Duplicating it would create a second site a future change has to move.
  });

  it("applies no high-temperature derating today", () => {
    // §2.4 item 1. Above the 25 °C reference the factor is a flat 1.0
    // (engine-ieee485.ts:32-35), so a 40 °C room sizes identically to a 25 °C one
    // even though elevated temperature shortens service life.
    expect(getTemperatureFactor(25)).toBe(1.0);
    expect(getTemperatureFactor(40)).toBe(1.0);
  });

  it("clamps below the coldest IEEE 485 Table 1 row (4.4 °C) to 1.300", () => {
    // EBATT-461 Sprint 3 / ADR-017 (h.1), ADR-018 (k): was 1.3333333333333333
    // under the retired closed form `1 / (1 − 0.01 × ΔT)`, which named a rule
    // that no longer exists. 0 °C is below the table, so the factor is held at
    // the coldest row's 1.300 and is NOT an IEEE 485 value — the engine
    // discloses that with the below-table warning. Exact, so `toBe`.
    // Expires with EBATT-461 / ADR-017 (h.1).
    expect(getTemperatureFactor(0)).toBe(1.3);
  });
});

describe("IEEE 485 engine — inert chemistry parameters", () => {
  /**
   * The exact 28 keys of `IEEE485Result`, written out by hand on purpose.
   * Deriving this list from the result, the interface, or anything else the
   * engine emits would make the assertion unfalsifiable — the failure mode caught
   * in EBATT-405's runtime probe, where the fixture equalled the probe's own
   * template so the check could not fail.
   *
   * EBATT-437 Sprint 3 grew this list 21 -> 22, under the protocol this file's
   * header sets out ("this key list grows — and the edit must carry the P07 ADR
   * citation"). P07's adjudication is
   * `adr/ADR-015-section-method-adjudication.md`, and EBATT-437 §4.3 mandates
   * the added field. The growth is STRUCTURAL only: no pinned VALUE in this file
   * moved, including the 120 Ah production figure and the arity-3
   * `complianceNotes` `toEqual` above, both of which are byte-unchanged.
   */
  const IEEE485_RESULT_KEYS = [
    "agingFactor", "avgCurrent",
    // EBATT-724 / DV-13 added `capacityRatingBasis`, the rating basis of
    // `requiredCellCapacity`. It sorts after "avgCurrent" ("av" < "ca") and
    // before "cellsInSeries" ("ca" < "ce") under the default code-unit sort.
    // STRUCTURAL ONLY — no pinned VALUE in this file moved: the field states
    // the basis the arithmetic already used, and `sizeProductionCase()`
    // supplies no voltage input, so its basis is 8 / 25 / null / false.
    "capacityRatingBasis",
    "cellsInSeries",
    // EBATT-787 added `chargeVoltageCompensation`, float and equalize at the
    // lowest expected electrolyte temperature and the ADR-019 (c) upper bound
    // there, under ADR-019 (b.2)
    // (`adr/ADR-019-owner-adjudication-eodv-equalize-voltage-window.md:104-112`).
    // It sorts after "cellsInSeries" ("ce" < "ch") and before "complianceNotes"
    // ("ch" < "co") under the default code-unit sort. STRUCTURAL ONLY — no
    // pinned VALUE in this file moved: `sizeProductionCase()` sends no voltage
    // input, so its value is the compensated arm at 25 °C with null equalize.
    "chargeVoltageCompensation",
    "complianceNotes",
    // EBATT-454 (P23b3) added `constructionClassBasis`, the machine-readable
    // twin of CLASS_DEGRADE_NOTE. It sorts after "complianceNotes" (a proper
    // prefix relationship on "co", so the shorter sorts first) and before
    // "designMargin" ("c" < "d") under the default code-unit sort. The growth
    // is STRUCTURAL only: no pinned VALUE in this file moved — the 120 Ah
    // production figure, the `cellsInSeries` 24 pin, the empty-array
    // `warnings` pin and the arity-3 `complianceNotes` `toEqual` at :138-142
    // are all byte-unchanged, because `sizeProductionCase()` supplies no model
    // and therefore resolves basis "no-model" (SPEC §5 Sprint 3, D4).
    "constructionClassBasis",
    "designMargin", "effectiveEfficiency", "energyCapacity",
    // EBATT-445 / ADR-020 (m).3 added `longEndClampApplied`, the Kt long-end
    // clamp disclosure flag. It sorts after "energyCapacity" and before
    // "maxCumulativeCellSize" ("e" < "l" < "m") under the default code-unit
    // sort.
    "longEndClampApplied",
    "maxCumulativeCellSize", "peakCurrent", "peakToAverageRatio", "periods",
    // EBATT-419 added `subHourFloorApplied`, the sub-hour floor disclosure flag.
    // It sorts after "stringCapacity" ("st" < "su") and before
    // "tempMarginAdjustment" under the default code-unit sort.
    "requiredCellCapacity",
    // EBATT-456 (P24) added `sizingProvenance` (ADR-016 (g.3) `:140`), sorting
    // after "requiredCellCapacity" ("r" < "s") and before "stringCapacity"
    // ("si" < "st"). STRUCTURAL ONLY — no pinned VALUE moves:
    // `sizeProductionCase()` supplies no model/class/curve, so it resolves
    // tier 3 -> "catalogue-table" (SPEC §2.3). `Object.keys` includes present
    // keys, which is the runtime pin that the engine ALWAYS emits this field.
    "sizingProvenance",
    "stringCapacity", "subHourFloorApplied",
    "tempMarginAdjustment",
    "temperatureFactor", "totalDurationHours", "uncorrectedCellSize",
    // EBATT-441 added `voltageWindow`, the IEEE 485 §6.2.2 voltage-window
    // verdict, mandated by `adr/ADR-017-temperature-voltage-window-procurement.md`
    // ruling (i) and `adr/ADR-019-owner-adjudication-eodv-equalize-voltage-window.md`
    // ruling (c). It sorts after "uncorrectedCellSize" and before "warnings"
    // ("u" < "v" < "w") under the default code-unit sort. The growth is
    // STRUCTURAL only: no pinned VALUE in this file moved, including the 120 Ah
    // production figure, the `cellsInSeries` 24 pin, the empty-array `warnings`
    // pin and the arity-3 `complianceNotes` `toEqual`, all four of which are
    // byte-unchanged. `Object.keys` includes keys whose value is `null`, which
    // is what makes this the runtime pin on "the engine ALWAYS emits the field"
    // even though the declaration is optional.
    "voltageWindow",
    // EBATT-437 / ADR-015 added `worstCaseKtPeriod`, the period `worstCaseKt`
    // was read from within the governing section. It sorts between
    // "worstCaseKt" (a proper prefix, so shorter first) and "worstCasePeriod"
    // ("K" < "P") under the default code-unit sort.
    "warnings", "worstCaseKt", "worstCaseKtPeriod", "worstCasePeriod",
  ];

  it("emits no field derived from maxDOD or peukertN today", () => {
    // §2.4 item 3. BATTERY_SPECS declares `maxDOD` and `peukertN` for every
    // chemistry (battery-specs.ts:22-24 et al) and the engine reads neither, so
    // depth-of-discharge and the Peukert exponent do not influence the sized
    // capacity at all.
    //
    // EBATT-457 (P09) landed reference-only (ADR-018 (b)/(b.11)): `maxDOD`
    // now gates a `warnings[]` VALUE (see the margin assertion above and
    // `ieee485-maxdod-warning.test.ts`), never a sizing input. This key list
    // does NOT grow — the prior comment predicted growth "when P09 changes
    // that"; P09 landed without reading either parameter, so it doesn't.
    expect(Object.keys(sizeProductionCase()).sort()).toEqual(
      IEEE485_RESULT_KEYS,
    );
  });

  it("EBATT-724: the production case states its 8-hour / 25 °C basis with no end voltage", () => {
    expect(sizeProductionCase().capacityRatingBasis).toEqual({
      rateHours: 8,
      refTempC: 25,
      endCellVoltage: null,
      endVoltageAppliedToCapacity: false,
    });
  });

  // EBATT-445 Sprint 2 (ADR-020 (m).3): the period-level twin of
  // IEEE485_RESULT_KEYS above. Did not exist before this sprint — added
  // because `ktLongEndClampApplied` is OPTIONAL on `DutyCyclePeriod` (spec
  // §5.0 D2), so this exact-key assertion is the runtime pin that makes
  // optionality safe. 14 keys: the 13 that exist today, read from
  // shared/types.ts, plus this one.
  const DUTY_CYCLE_PERIOD_KEYS = [
    "Kt", "activeLoads", "cellSizeContribution", "cumulativeCellSize",
    "duration", "endTime", "ktFloorApplied", "ktLongEndClampApplied",
    "loadAtEnd", "loadAtStart", "loadChange", "periodNumber", "startTime",
    "timeToEnd",
  ];

  it("emits an exact 14-key DutyCyclePeriod shape, period-level twin of IEEE485_RESULT_KEYS", () => {
    const r = sizeProductionCase();
    expect(Object.keys(r.periods[0]).sort()).toEqual(DUTY_CYCLE_PERIOD_KEYS);
  });
});

/**
 * EBATT-424 Sprint 3, §8.1.4 — the input classes the 480-minute VRLA / 25 °C
 * fixture above STRUCTURALLY cannot see. Three of the four engine defects this
 * sprint fixes are invisible to it:
 *   - A4 / the annex-table Kt attribution: VRLA is lead-acid, so the RETRACTED
 *     (chemistry-scope) reading of A4 passes on that fixture. Only NiCd or
 *     lithium separates a real fix from the retracted one.
 *   - the temperature note's clause cite: the note is emitted only when
 *     `temperature !== 25`, so at 25 °C there is nothing to assert over.
 *   - the floored branch: `subHourFloorApplied` is false at 480 min, so that arm
 *     of the ternary never executes.
 * These are ADDITIONS, not edits to the exact-array pin — the pin keeps its
 * arity, ordering and `toEqual` (A7 operative).
 */
describe("IEEE 485 engine — EBATT-424 Kt provenance and clause cites", () => {
  /**
   * Deliberately RETYPED, not imported. This is a characterization pin: importing
   * `IEEE485_KT_PROVENANCE_PREFIX` from `constants-public.ts` would compare the
   * engine against itself, and the pin would then pass for ANY value the constant
   * happened to hold. Retyping is what makes it a pin — do NOT "fix" this.
   *
   * The repo's sharing rule (EBATT-424 §2.2: don't duplicate a literal across
   * surfaces) is about PRODUCTION surfaces and about probes that assert a shipped
   * string. It inverts here, for the same reason
   * `scripts/verify-ebatt-416-provenance-runtime.ts` gives for the opposite
   * choice: an assertion compared against its own source proves nothing. A pin
   * must hold an independent copy; a probe must import.
   */
  const KT_PREFIX = "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3";

  /** EBATT-782: the envelope-tier Kt note, retyped for the same reason as `KT_PREFIX`. */
  const KT_ENVELOPE_NOTE =
    "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; values from the conservative class envelope derived from the measured discharge series in the eBatt catalogue (VRLA).";

  function makeLoad(durationMinutes: number): LoadStep {
    return {
      id: 1,
      type: "dc",
      power: 0.5,
      current: 10.416667,
      startTime: 0,
      endTime: durationMinutes,
      duration: durationMinutes,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: `Continuous ${durationMinutes} min load`,
    };
  }

  function size(
    chemistry: IEEE485BatteryType,
    durationMinutes: number,
    temperature: number,
  ) {
    const r = calculateIEEE485BatterySize(
      [makeLoad(durationMinutes)],
      chemistry,
      temperature,
      1.15,
      SYSTEM_VOLTAGE,
    );
    expect(
      r,
      `engine returned null for ${chemistry} @ ${durationMinutes} min, ${temperature} °C`,
    ).not.toBeNull();
    return r!;
  }

  // EBATT-432 Sprint 2: hoisted and explicitly typed, NOT inlined into
  // `it.each`. An inline case array widens to `[string, string]`, which would
  // hand a `string` to the `size()` harness above and break the compile now that
  // its parameter is `IEEE485BatteryType`. Same seam as
  // `ieee485-chemistry-drift.test.ts:86`.
  //
  // EBATT-763 (#924) / ADR-016 (j.ii): nicad now carries NO IEEE 485
  // attribution. The pin moves from `toContain` to a whole-array `toEqual`
  // (A7: stronger, never weaker), with the expected notes RETYPED, not imported,
  // for the reason the `KT_PREFIX` docblock above gives.
  //
  // EBATT-912 Sprint 3 splits lithium out: it is sized by LFP-1, returns no
  // generic notes at all and carries the `lithiumSizing` block instead.
  const UNCOVERED_CHEMISTRIES: ReadonlyArray<
    [IEEE485BatteryType, readonly string[]]
  > = [
    [
      "nicad",
      [
        "Generic estimate, not IEEE 485 and not manufacturer data",
        "NiCd sizing uses the IEEE Std 1115-2025 section method (6.5.3) at a 20 °C rating basis, with no credit above 20 °C (6.3.2); the capacity rating factor is the shipped generic NiCd table, whose source is not recorded.",
        "Design margin of 15% applied.",
        "Ageing factor 1.20 applied: an eBatt default, equal to replacement at about 83 % of rated capacity. IEEE Std 1115-2025 6.3.3.4 sets no default.",
        "The battery is assumed fully charged when the discharge starts (IEEE Std 1115-2025 6.3.3.3).",
        "No correction for prolonged float charging applied (IEEE Std 1115-2025 6.4): the generic NiCd table does not state its charging basis.",
      ],
    ],
  ];
  it.each(UNCOVERED_CHEMISTRIES)(
    "carries no IEEE 485 attribution for %s, a chemistry outside IEEE 485",
    (chemistry, expectedNotes) => {
      const notes = size(chemistry, 480, 25).complianceNotes;
      expect(notes).toEqual(expectedNotes);
      // A4 operative — table-existence, not chemistry-scope. The retracted A4
      // would have licensed the annex on the lead-acid arm; this case proves the
      // fix is uniform rather than lead-acid-shaped.
      expect(notes.join("\n")).not.toMatch(/Annex\s+A\s+Table\s+A\.\d/i);
    },
  );

  it("sizes lithium by LFP-1 with no generic notes and the lithium block", () => {
    const r = size("lithium", 480, 25);
    expect(r.complianceNotes).toEqual([]);
    expect(r.lithiumSizing).toBeDefined();
    expect(r.lithiumSizing!.methodVersion).toBe("LFP-2");
  });

  it("cites §6.3.2 on the temperature note, which only exists when temperature !== 25", () => {
    const notes = size("vrla", 480, 30).complianceNotes;
    // Non-vacuity FIRST: prove the note EXISTS before asserting anything about
    // what it does not say. At 25 °C it is absent and every absence check below
    // would pass while the wrong cite still shipped.
    const tempNote = notes.find((n) => n.startsWith("Temperature correction factor"));
    expect(
      tempNote,
      "no temperature note was emitted at 30 °C — the conditional broke, and the " +
        "clause assertions below are scanning nothing",
    ).toBeDefined();
    expect(tempNote).toMatch(
      /^Temperature correction factor \d\.\d{3} applied per §6\.3\.2\.$/,
    );
    // A3 — the superseded numbering is gone, not merely supplemented.
    expect(notes.join("\n")).not.toMatch(/per Section 5\.\d/);
  });

  it("names the envelope tier on the floored branch, keeping its ordering and its arity", () => {
    const r = size("vrla", 30, 25);
    expect(r.subHourFloorApplied).toBe(true);
    const notes = r.complianceNotes;
    const ktNote = notes.find((n) => n.startsWith(KT_PREFIX));
    expect(
      ktNote,
      "the Kt provenance note is gone — the floored branch is scanning nothing",
    ).toBeDefined();
    // EBATT-782: the "except where capped" qualifier is retired; the note names the
    // envelope tier itself, and the disclosure below still follows it.
    expect(ktNote).toBe(KT_ENVELOPE_NOTE);
    // A7 property 4 / §3.3 emission shape: the floor disclosure is still the LAST
    // entry and the arity is 4 (method, Kt, design margin, floor disclosure — the
    // temperature note is absent at 25 °C). Cross-lane canary for EBATT-419.
    expect(notes).toHaveLength(4);
    expect(notes[notes.length - 1]).toBe(SUB_HOUR_FLOOR_NOTE);
  });
});
