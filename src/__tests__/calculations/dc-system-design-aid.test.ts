/**
 * EBATT-466 (A06) Sprint 1 — the DCSC design-aid disclosure contract.
 * ADR-017 ruling (e), owner 2026-09-02: the IEEE 485 engine's capacity is the
 * figure a customer procures against; the DC System Configurator's
 * `optimumBatteryCapacityAh` is a design aid. Sprint 1 lands the constant and
 * the payload channel only — NOTHING RENDERS YET, and that is deliberate
 * (SPEC §5 Sprint 1). The render-side fences arrive in Sprints 2–4.
 *
 * Two cases here are regression fences rather than contract pins and must not
 * be dropped: case 3 (plan D8(a) — the static label must never be folded into
 * EBATT-462's conditional `warnings` channel) and case 6 (F1 — A06 ADDED a
 * constant, it did not reuse or reword EBATT-458's).
 */
import { describe, it, expect, vi } from "vitest";

// `dc-system/engine.ts:9` and `dc-system/tables.ts:8` both carry
// `import 'server-only'`, which throws outside a react-server condition.
// MUST precede the imports (the pattern at dc-system-characterization.test.ts:23-25).
vi.mock("server-only", () => ({}));

import { computeDcSystemDemand } from "@/lib/calculations/server/dc-system/engine";
import {
  CHECKED_NOT_SIZED_NOTE,
  DESIGN_AID_NOTE,
  DESIGN_AID_TAG,
  DISCLOSURE_NOTE,
  REFERENCE_ONLY_NOTE,
} from "@/lib/calculations/shared/reference-only-parameters";
import type { DcSystemCalculationInput } from "@/lib/calculations/shared/dc-system-types";

/**
 * The reported production case: 500 W continuous over 8 h on a 48 V bank.
 * Restated as a literal rather than imported from
 * `dc-system-characterization.test.ts:34-38` — test-to-test imports are not a
 * pattern here (that file states the rule at :41-45) and would couple two
 * independent records.
 */
const DCSC_PRODUCTION_CASE: DcSystemCalculationInput = {
  nominalBatteryVoltage: 48, futureGrowthContingencyPercent: 0, designMarginPercent: 15,
  batteryTemperatureDegreesC: 25, depthOfDischargePercent: 75, rechargeRatePercent: 10,
  loads: [{ isContinuous: true, powerWatts: 500, durationMinutes: 480 }],
};

/** Below `TEMPERATURE_TABLE_FLOOR_DEGREES_C` (4.4 °C), so EBATT-462's
 *  conditional temperature warning fires. Same system otherwise. */
const SUB_FLOOR_CASE: DcSystemCalculationInput = {
  ...DCSC_PRODUCTION_CASE,
  batteryTemperatureDegreesC: -5,
};

describe("EBATT-466 — capacityBasisNote is the DCSC's design-aid disclosure", () => {
  it("case 1 — computeDcSystemDemand returns DESIGN_AID_NOTE, compared BY SYMBOL", () => {
    // By symbol, never a pasted literal: a retyped sentence must fail here.
    // That is the whole point — a drifted copy is invisible to a literal check.
    expect(computeDcSystemDemand(DCSC_PRODUCTION_CASE).capacityBasisNote).toBe(DESIGN_AID_NOTE);
  });

  it("case 2 — the field is present and IDENTICAL at 25 °C and at −5 °C", () => {
    const warm = computeDcSystemDemand(DCSC_PRODUCTION_CASE);
    const cold = computeDcSystemDemand(SUB_FLOOR_CASE);
    // Static, not routed through the conditional channel: the input moved, the
    // disclosure did not.
    expect(warm.capacityBasisNote).toBe(DESIGN_AID_NOTE);
    expect(cold.capacityBasisNote).toBe(DESIGN_AID_NOTE);
    expect(cold.capacityBasisNote).toBe(warm.capacityBasisNote);
  });

  it("case 3 — warnings is unchanged in both cases (the plan D8(a) fence)", () => {
    // RED BY DESIGN if anyone folds the always-present label into `warnings`:
    // an always-true entry would destroy EBATT-462's contract that an absent
    // safety disclosure and an empty one must not look alike.
    expect(computeDcSystemDemand(DCSC_PRODUCTION_CASE).warnings).toEqual([]);
    const coldWarnings = computeDcSystemDemand(SUB_FLOOR_CASE).warnings;
    expect(coldWarnings).toHaveLength(1);
    expect(coldWarnings).not.toContain(DESIGN_AID_NOTE);
  });

  it("case 4 — every numeric field is byte-identical: no arithmetic moved", () => {
    const r = computeDcSystemDemand(DCSC_PRODUCTION_CASE);
    expect(r.batteryAgingFactor).toBe(1.25);
    expect(r.capacityRatingFactor).toBe(1.1);
    expect(r.batteryTemperatureCorrectionFactor).toBe(1);
    expect(r.totalLoadWatts).toBe(500);
    expect(r.totalEnergyDemandWh).toBe(4000);
    expect(r.designEnergyDemandWh).toBe(4600);
    expect(r.optimumBatteryCapacityAh).toBe(175.69444444444446);
    expect(r.continuousLoadCurrentA).toBe(10.416666666666666);
    expect(r.optimumChargerContinuousRatingA).toBe(27.986111111111114);
  });
});

/**
 * D-2's three patterns and its negation, RESTATED rather than imported:
 * `dcsc-standard-attribution-guard.test.ts` keeps them module-private and
 * test-to-test imports are not a pattern here. Keep in step with that file.
 */
const ATTRIBUTION_PATTERNS: readonly [RegExp, string][] = [
  [/(capacity\s+rating|K_?t\b|R_?t\b)[^.\n]{0,120}?(IEEE|485|§\s*6\.4)/gi, "capacity-rating → standard"],
  [/(IEEE|485|§\s*6\.4)[^.\n]{0,120}?(capacity\s+rating|K_?t\b|R_?t\b)/gi, "standard → capacity-rating"],
  [/(conforms?\s+to|compliant\s+with|per\s+IEEE|in\s+accordance\s+with)[^.\n]{0,60}?485/gi, "conformance frame"],
];
const NEGATION = /\b(no|not|never|neither|nor|cannot|can't|isn't|non-)\b/i;

/** Un-negated attribution windows in `text`, labelled. Mirrors the guard's
 *  overlapping-restart scan so a second frame on one line is not missed. */
function unNegatedFrames(text: string): string[] {
  const hits: string[] = [];
  for (const [pattern, label] of ATTRIBUTION_PATTERNS) {
    const scanner = new RegExp(pattern.source, pattern.flags);
    let m: RegExpExecArray | null;
    while ((m = scanner.exec(text)) !== null) {
      if (!NEGATION.test(m[0])) hits.push(`[${label}] matched "${m[0]}"`);
      scanner.lastIndex = m.index + 1;
    }
  }
  return hits;
}

describe("EBATT-466 — the disclosure constants are well-formed", () => {
  it("case 5 — DESIGN_AID_NOTE carries no un-negated attribution frame", () => {
    // The constant names the standard positively — it must, that is the ruling —
    // so assert here that it still does not read as an attribution of the DCSC
    // capacity rating factor. Sprint 5's A-5 must not be the first place a
    // reworded string is caught, and Sprint 4 puts this text on scanned surfaces.
    expect(unNegatedFrames(DESIGN_AID_NOTE)).toEqual([]);
    expect(unNegatedFrames(DESIGN_AID_TAG)).toEqual([]);
    // Both halves of the ruling, stated: it IS a design aid, and it is NOT the
    // figure to procure against. A note carrying only one half fails RA-4.
    expect(DESIGN_AID_NOTE.toLowerCase()).toContain("design aid");
    expect(DESIGN_AID_NOTE.toLowerCase()).toContain("not the procurement figure");
  });

  it("case 6 — EBATT-458's constants and DISCLOSURE_NOTE are untouched (the F1 fence)", () => {
    // A06 ADDED a constant. It did not reuse or reword either of these, and it
    // did not gain a third tier — `ieee485-displayed-parameter-guard.test.ts`
    // pins the map to exactly two.
    expect(REFERENCE_ONLY_NOTE).toBe("Reference value only — it is not applied in this calculation.");
    expect(CHECKED_NOT_SIZED_NOTE).toBe(
      "Reference value — the sized result is checked against it, never sized from it.",
    );
    expect(Object.keys(DISCLOSURE_NOTE)).toHaveLength(2);
    expect(Object.values(DISCLOSURE_NOTE)).not.toContain(DESIGN_AID_NOTE);
  });
});
