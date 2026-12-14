/**
 * EBATT-BUGFIX-3261 — boundary pins for `resolveDatasheetKt`.
 *
 * A duty-cycle step that ends exactly on a product's printed duration derives its
 * time-to-section-end by float subtraction (`ieee485-section-walk.ts:95`), so the
 * computed duration can land a hair outside the curve's printed span:
 * `300.083333 - 300 = 0.0833329999999819` against a printed 5-second key of
 * 0.083333 minutes. Before this fix the strict comparisons classified that measured
 * point as `clamped-short` and the engine fell back to the generic table.
 *
 * Cases 1 and 2 are RED against the unmodified resolver and GREEN after the
 * tolerance fix. Cases 3 and 4 pass before and after: clearly-outside still clamps,
 * and the tolerance stays bounded at 1e-6 min.
 */
import { describe, it, expect, vi } from "vitest";

// The module under test carries `import 'server-only'`, which throws outside
// a react-server condition. MUST precede the subject import.
// Precedent: ieee485-datasheet-resolve.test.ts:24-26.
vi.mock("server-only", () => ({}));

import { resolveDatasheetKt } from "@/lib/calculations/server/tables/kt-datasheet-resolve";
import type { DatasheetCurve } from "@/lib/calculations/server/tables/kt-datasheet-derive";

/**
 * Mimics the reported NiCd geometry: a printed span from a 5-second key
 * (0.083333 min) to a 300-minute anchor (the vector's 300-min step), hand-built so the suite
 * imports no fixture (the NiCd check vector is owned by EBATT-946 S4).
 */
const CURVE: DatasheetCurve = {
  endVoltageVpc: 1.0,
  anchorMinutes: 300,
  fractions: { 0.083333: 0.025, 60: 0.769, 300: 1 },
  measuredRange: { minMinutes: 0.083333, maxMinutes: 300 },
  pointCount: 3,
};

describe("EBATT-BUGFIX-3261 — resolveDatasheetKt measured-range boundary", () => {
  it("case 1: a float-short duration at the first printed key is measured, not clamped-short", () => {
    const t = 300.083333 - 300;
    // The premise: float subtraction lands a hair below the printed 5-second key.
    expect(t).toBeLessThan(CURVE.measuredRange.minMinutes);

    const result = resolveDatasheetKt(CURVE, t);
    expect(result.basis).toBe("measured");
    expect(result.outsideMeasuredRange).toBe(false);
    // Interpolation is untouched: at or below the shortest key it clamps to that key.
    expect(result.kt).toBe(0.025);
  });

  it("case 2: a float-long duration at the last printed key is measured, not clamped-long", () => {
    const result = resolveDatasheetKt(CURVE, CURVE.measuredRange.maxMinutes + 1e-12);
    expect(result.basis).toBe("measured");
    expect(result.outsideMeasuredRange).toBe(false);
  });

  it("case 3: clearly outside the span still clamps and discloses", () => {
    const short = resolveDatasheetKt(CURVE, CURVE.measuredRange.minMinutes / 2);
    expect(short.basis).toBe("clamped-short");
    expect(short.outsideMeasuredRange).toBe(true);

    const long = resolveDatasheetKt(CURVE, CURVE.measuredRange.maxMinutes + 1);
    expect(long.basis).toBe("clamped-long");
    expect(long.outsideMeasuredRange).toBe(true);
  });

  it("case 4: the tolerance is bounded — 2e-6 outside still clamps", () => {
    const short = resolveDatasheetKt(CURVE, CURVE.measuredRange.minMinutes - 2e-6);
    expect(short.basis).toBe("clamped-short");
    expect(short.outsideMeasuredRange).toBe(true);

    const long = resolveDatasheetKt(CURVE, CURVE.measuredRange.maxMinutes + 2e-6);
    expect(long.basis).toBe("clamped-long");
    expect(long.outsideMeasuredRange).toBe(true);
  });
});
