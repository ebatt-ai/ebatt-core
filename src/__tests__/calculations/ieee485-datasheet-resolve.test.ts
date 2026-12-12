/**
 * EBATT-450 Sprint 4 (P23a) — unit pins for `resolveDatasheetKt`.
 *
 * SUBJECT: Sprint 3's `kt-datasheet-resolve.ts` (already merged, reviewed at
 * `d670d61b`, and NOT touched by this file). This suite pins the module's
 * behaviour; it does not amend it.
 *
 * Two properties this suite protects: (1) interpolation is logarithmic, not
 * linear (case 3); (2) out-of-range durations clamp and disclose, never
 * extrapolate (ADR-020 (m).2 / ADR-019 (d), cases 4-7).
 *
 * REFINES SPEC SECTION 5 SPRINT 4 CASE 8: the spec's wording claims a
 * single-key curve "reports a clamp basis... at every duration." That is
 * false at the duration equal to the single key itself — `durationMinutes
 * < minMinutes` and `durationMinutes > maxMinutes` are both false there, so
 * `resolveDatasheetKt` correctly returns `basis: "measured"`. Case 8 below
 * asserts the true behaviour; the module is correct and was not changed.
 */
import { describe, it, expect, vi } from "vitest";

// The module under test carries `import 'server-only'`, which throws outside
// a react-server condition. MUST precede the subject import.
// Precedent: ieee485-datasheet-derive.test.ts:24-27.
vi.mock("server-only", () => ({}));

import { resolveDatasheetKt } from "@/lib/calculations/server/tables/kt-datasheet-resolve";
import { logarithmicInterpolate } from "@/lib/calculations/server/utils-math";
import type { DatasheetCurve } from "@/lib/calculations/server/tables/kt-datasheet-derive";

/**
 * Dyadic fractions (0.75, 15/16, 1) so exact-equality assertions on the two
 * clamp branches are exact in IEEE-754, not accidentally exact. Mirrors the
 * Sprint 2 suite's MEASURED_GROUP shape after normalisation.
 */
const CURVE: DatasheetCurve = {
  endVoltageVpc: 1.75,
  anchorMinutes: 480,
  fractions: { 60: 0.75, 240: 0.9375, 480: 1 },
  measuredRange: { minMinutes: 60, maxMinutes: 480 },
  pointCount: 3,
};

/**
 * A single-key curve. Not producible by `deriveDatasheetCurve` — Gate 3
 * requires the shared detector's `measured` verdict, which needs at least
 * MIN_POINTS_FOR_VERDICT (3) distinct durations. This is a hand-built
 * literal exercising the resolver's defensive behaviour at a boundary its
 * only current producer cannot reach.
 */
const SINGLE_KEY_CURVE: DatasheetCurve = {
  endVoltageVpc: 1.75,
  anchorMinutes: 480,
  fractions: { 480: 1 },
  measuredRange: { minMinutes: 480, maxMinutes: 480 },
  pointCount: 1,
};

const SWEEP_START_MINUTES = 6;
const SWEEP_END_MINUTES = 4800;
const SWEEP_STEP_MINUTES = 6;

function sweepDurations(): number[] {
  const durations: number[] = [];
  for (let t = SWEEP_START_MINUTES; t <= SWEEP_END_MINUTES; t += SWEEP_STEP_MINUTES) {
    durations.push(t);
  }
  return durations;
}

describe("EBATT-450 Sprint 4 — resolveDatasheetKt", () => {
  it("case 1: at each measured key, kt equals that key's fraction and basis is measured", () => {
    const at60 = resolveDatasheetKt(CURVE, 60);
    expect(at60.kt).toBe(0.75);
    expect(at60.basis).toBe("measured");
    expect(at60.outsideMeasuredRange).toBe(false);

    const at240 = resolveDatasheetKt(CURVE, 240);
    expect(at240.kt).toBeCloseTo(0.9375, 12);
    expect(at240.basis).toBe("measured");
    expect(at240.outsideMeasuredRange).toBe(false);

    const at480 = resolveDatasheetKt(CURVE, 480);
    expect(at480.kt).toBe(1);
    expect(at480.basis).toBe("measured");
    expect(at480.outsideMeasuredRange).toBe(false);
  });

  it("case 2: at the anchor (480 min), kt is 1 and basis is measured, not a clamp", () => {
    const result = resolveDatasheetKt(CURVE, 480);
    expect(result.kt).toBe(1);
    expect(result.basis).toBe("measured");
  });

  it("case 3: interpolation is logarithmic, not linear", () => {
    const result = resolveDatasheetKt(CURVE, 120);
    const expected = logarithmicInterpolate(120, 60, 240, 0.75, 0.9375);
    expect(result.kt).toBe(expected);

    const linear = 0.75 + (0.9375 - 0.75) * ((120 - 60) / (240 - 60));
    expect(Math.abs(result.kt - linear)).toBeGreaterThan(1e-6);
  });

  it("case 4: below minMinutes, kt clamps to the shortest key and discloses clamped-short", () => {
    for (const duration of [30, 6]) {
      const result = resolveDatasheetKt(CURVE, duration);
      expect(result.kt).toBe(0.75);
      expect(result.basis).toBe("clamped-short");
      expect(result.outsideMeasuredRange).toBe(true);
    }
  });

  it("case 5: above maxMinutes, kt clamps to the longest key and discloses clamped-long", () => {
    for (const duration of [960, 4800]) {
      const result = resolveDatasheetKt(CURVE, duration);
      expect(result.kt).toBe(1);
      expect(result.basis).toBe("clamped-long");
      expect(result.outsideMeasuredRange).toBe(true);
    }
  });

  it("case 6: swept kt never extrapolates past the curve's own fraction bounds", () => {
    const fractionValues = Object.values(CURVE.fractions);
    const lowerBound = Math.min(...fractionValues);
    const upperBound = Math.max(...fractionValues);

    for (const duration of sweepDurations()) {
      const { kt } = resolveDatasheetKt(CURVE, duration);
      expect(kt).toBeGreaterThanOrEqual(lowerBound);
      expect(kt).toBeLessThanOrEqual(upperBound);
    }
  });

  it("case 7: outsideMeasuredRange is true iff the duration is outside [min, max], and basis matches the side", () => {
    const { minMinutes, maxMinutes } = CURVE.measuredRange;

    for (const duration of sweepDurations()) {
      const result = resolveDatasheetKt(CURVE, duration);
      const expectedOutside = duration < minMinutes || duration > maxMinutes;
      expect(result.outsideMeasuredRange).toBe(expectedOutside);

      if (duration < minMinutes) {
        expect(result.basis).toBe("clamped-short");
      } else if (duration > maxMinutes) {
        expect(result.basis).toBe("clamped-long");
      } else {
        expect(result.basis).toBe("measured");
      }
    }
  });

  it("case 8: a single-key curve resolves to that key everywhere, measured only at the key itself", () => {
    for (const duration of sweepDurations()) {
      const result = resolveDatasheetKt(SINGLE_KEY_CURVE, duration);
      expect(result.kt).toBe(1);
      expect(Number.isNaN(result.kt)).toBe(false);

      if (duration < 480) {
        expect(result.basis).toBe("clamped-short");
      } else if (duration > 480) {
        expect(result.basis).toBe("clamped-long");
      } else {
        expect(result.basis).toBe("measured");
      }
    }
  });
});
