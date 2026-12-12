/**
 * EBATT-450 Sprint 2 (P23a) — unit pins for `deriveDatasheetCurve`.
 *
 * SUBJECT: Sprint 1's `kt-datasheet-derive.ts` (already merged, reviewed, and
 * NOT touched by this file). This suite pins the module's behaviour; it does
 * not amend it.
 *
 * Pins, in order: the four refusal gates AND their precedence (chemistry ->
 * EODV -> provenance -> anchor), plus the per-product normalisation property
 * whose violation would silently invalidate every number this module ever
 * produces. Case 2 is that property's pin, by construction rather than by a
 * magic number — it is the load-bearing case in this file.
 *
 * Fixture verdicts (see each constant's comment) are hand-derived against
 * `classifyDischargeSeries`'s decision procedure
 * (`src/lib/validation/synthetic-discharge.ts:77`), not guessed: pointCount,
 * relativeSpread vs. `CONSTANT_AH_TOLERANCE`, then monotonicity of delivered
 * Ah. A mistyped fixture would turn a happy-path case into a silent refusal.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The module under test carries `import 'server-only'`, which throws outside
// a react-server condition. MUST precede the subject import.
// Precedent: ieee485-sub-hour-floor.test.ts:20-25.
vi.mock("server-only", () => ({}));

import {
  deriveDatasheetCurve,
  DATASHEET_ANCHOR_MINUTES,
} from "@/lib/calculations/server/tables/kt-datasheet-derive";
import { classifyRateSeries } from "@/lib/batteries/discharge-provenance";

/** Happy path. 3 distinct durations, spread 0.2727 > 0.01, rising -> `measured`. */
const MEASURED_GROUP: Record<string, number> = { "60": 90, "240": 27.5, "480": 15 };

/** C/t fill-in: delivered Ah constant at 100 across all rows, spread 0 -> `derived`. */
const CONSTANT_AH_GROUP: Record<string, number> = { "60": 100, "240": 25, "480": 12.5 };

/** 2 distinct durations -> `unknown` below MIN_POINTS_FOR_VERDICT. Carries the 480 row
 * on purpose, so its refusal proves Gate 3 fires before Gate 4. */
const TWO_POINT_GROUP: Record<string, number> = { "60": 100, "480": 12.5 };

/** Delivered Ah [90,100,110], spread 0.20, rising -> `measured`, but no 480 row. */
const NO_ANCHOR_GROUP: Record<string, number> = { "60": 90, "120": 50, "240": 27.5 };

/** Named per quality-gates.md "no magic numbers". Scale-invariance is case 2's subject. */
const AMPS_SCALE = 2.4;

describe("EBATT-450 Sprint 2 — deriveDatasheetCurve gates and normalisation", () => {
  it("case 1: the anchor identity", () => {
    const result = deriveDatasheetCurve("vrla", { "1.75": MEASURED_GROUP }, 1.75);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}: ${result.detail}`);
    expect(result.curve.fractions[480]).toBe(1);
    expect(result.curve.anchorMinutes).toBe(DATASHEET_ANCHOR_MINUTES);
    expect(result.curve.endVoltageVpc).toBe(1.75);
  });

  it("case 2: normalisation cancels a constant multiplicative amps offset", () => {
    const scaledGroup = Object.fromEntries(
      Object.entries(MEASURED_GROUP).map(([k, amps]) => [k, amps * AMPS_SCALE]),
    );
    const base = deriveDatasheetCurve("vrla", { "1.75": MEASURED_GROUP }, 1.75);
    const scaled = deriveDatasheetCurve("vrla", { "1.75": scaledGroup }, 1.75);
    expect(base.ok).toBe(true);
    expect(scaled.ok).toBe(true);
    if (!base.ok || !scaled.ok) throw new Error("expected both derivations ok");
    const baseKeys = Object.keys(base.curve.fractions).sort();
    const scaledKeys = Object.keys(scaled.curve.fractions).sort();
    expect(scaledKeys).toEqual(baseKeys);
    expect(baseKeys.length).toBeGreaterThan(0);
    for (const key of baseKeys) {
      expect(Math.abs(scaled.curve.fractions[Number(key)] - base.curve.fractions[Number(key)])).toBeLessThan(1e-12);
    }
  });

  it("case 3: nameplate independence, asserted two ways", () => {
    expect(deriveDatasheetCurve.length).toBe(3);
    const MODULE_SOURCE = readFileSync(
      join(process.cwd(), "src/lib/calculations/server/tables/kt-datasheet-derive.ts"),
      "utf-8",
    );
    expect(MODULE_SOURCE.length).toBeGreaterThan(0);
    expect(MODULE_SOURCE).not.toContain("nominal_capacity_ah");
  });

  it("case 4: chemistry scope — lithium refused, NiCd delegates to C.1, lead-acid admitted", () => {
    const rates = { "1.75": MEASURED_GROUP };
    const lithium = deriveDatasheetCurve("lithium", rates, 1.75);
    const vrla = deriveDatasheetCurve("vrla", rates, 1.75);
    const vla = deriveDatasheetCurve("vla", rates, 1.75);
    expect(lithium.ok).toBe(false);
    if (lithium.ok) throw new Error("expected lithium refused");
    expect(lithium.reason).toBe("chemistry-out-of-scope");
    expect(vrla.ok).toBe(true);
    expect(vla.ok).toBe(true);

    // EBATT-946 S3: NiCd now delegates to `kt-nicad-derive`. The 3-argument call
    // carries the defaulted `NaN` rated capacity, which the shared helper refuses
    // with `no-anchor-row` — never a silent derivation from 0.
    const nicadWithoutRated = deriveDatasheetCurve("nicad", rates, 1.75);
    expect(nicadWithoutRated.ok).toBe(false);
    if (nicadWithoutRated.ok) throw new Error("expected nicad no-anchor-row refusal");
    expect(nicadWithoutRated.reason).toBe("no-anchor-row");

    // With the printed C5 rated capacity, the same 480-only measured group is
    // accepted at the C5 (300-minute) anchor; 480 is the longest measured row, not
    // the anchor, and is not refused (amendment 5 / C.1).
    const nicad = deriveDatasheetCurve("nicad", rates, 1.75, 6);
    expect(nicad.ok).toBe(true);
    if (!nicad.ok) throw new Error(`expected nicad ok, got ${nicad.reason}: ${nicad.detail}`);
    expect(nicad.curve.anchorMinutes).toBe(300);
    expect(nicad.curve.pointCount).toBe(3);
    expect(nicad.curve.measuredRange.maxMinutes).toBe(480);
  });

  it("case 5: Gate 3 provenance, with the detector as sole authority", () => {
    const result = deriveDatasheetCurve("vrla", { "1.75": CONSTANT_AH_GROUP }, 1.75);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected series-not-measured refusal");
    expect(result.reason).toBe("series-not-measured");
    expect(result.detail).toBe(classifyRateSeries(CONSTANT_AH_GROUP).reason);
    expect(result.detail).toContain("C/t fill-in");
  });

  it("case 6: a short series routes through the same detector", () => {
    const result = deriveDatasheetCurve("vrla", { "1.75": TWO_POINT_GROUP }, 1.75);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected series-not-measured refusal");
    expect(result.reason).toBe("series-not-measured");
    expect(classifyRateSeries(TWO_POINT_GROUP).pointCount).toBe(2);
  });

  it("case 7: Gate 2 exact EODV match, no nearest-neighbour fallback", () => {
    const rates = { "1.75": MEASURED_GROUP, "1.85": NO_ANCHOR_GROUP };
    const at175 = deriveDatasheetCurve("vrla", rates, 1.75);
    expect(at175.ok).toBe(true);
    if (!at175.ok) throw new Error(`expected ok, got ${at175.reason}`);
    expect(at175.curve.endVoltageVpc).toBe(1.75);
    expect(at175.curve.fractions[480]).toBe(1);

    const at185 = deriveDatasheetCurve("vrla", rates, 1.85);
    expect(at185.ok).toBe(false);
    if (at185.ok) throw new Error("expected 1.85 group refused at Gate 4");
    expect(at185.reason).toBe("no-anchor-row");

    const at180 = deriveDatasheetCurve("vrla", rates, 1.8);
    expect(at180.ok).toBe(false);
    if (at180.ok) throw new Error("expected 1.80 to refuse rather than substitute a neighbour");
    expect(at180.reason).toBe("no-matching-eodv-group");
  });

  it("case 8: Gate 4 anchor row", () => {
    const result = deriveDatasheetCurve("vrla", { "1.75": NO_ANCHOR_GROUP }, 1.75);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected no-anchor-row refusal");
    expect(result.reason).toBe("no-anchor-row");
    expect(classifyRateSeries(NO_ANCHOR_GROUP).provenance).toBe("measured");
  });

  it("case 9: reported span and point count", () => {
    const result = deriveDatasheetCurve("vrla", { "1.75": MEASURED_GROUP }, 1.75);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}: ${result.detail}`);
    expect(result.curve.measuredRange.minMinutes).toBe(60);
    expect(result.curve.measuredRange.maxMinutes).toBe(480);
    expect(result.curve.pointCount).toBe(3);
    expect(Object.keys(result.curve.fractions).length).toBe(3);
  });
});
