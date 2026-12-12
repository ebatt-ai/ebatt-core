/**
 * EBATT-408 Sprint 2 — unit tests for the measured/synthesised discharge
 * detector (SPEC §4.1, §Sprint 2 test list).
 *
 * Every fixture is a literal. No random data, no clock.
 */
import { describe, it, expect } from "vitest";
import {
  classifyDischargeSeries,
  CONSTANT_AH_TOLERANCE,
  MIN_POINTS_FOR_VERDICT,
  type DischargePoint,
} from "../lib/validation/synthetic-discharge";

/** Synthetic C/t fill-in: amps = C / (t/60), so delivered Ah is constant. */
function syntheticSeries(capacityAh: number, durations: number[]): DischargePoint[] {
  return durations.map((durationMinutes) => ({
    durationMinutes,
    amps: capacityAh / (durationMinutes / 60),
  }));
}

// 4 OPzV 200, end_voltage_vpc 1.85 — real catalogue data, the narrowest
// genuine VRLA spread in the export (EBATT-408 Sprint 1, Q5).
// Source: scripts/audit/data/EBATT-408-raw-output.json, queries[15].results
// (battery id 9). Re-verified row-by-row against that file before use.
const VRLA_CONTROL: DischargePoint[] = [
  { durationMinutes: 1440, amps: 19.6308577701083 }, // 471.1405864825992 Ah
  { durationMinutes: 2880, amps: 10.9060320945046 }, // 523.4895405362208 Ah
  { durationMinutes: 6000, amps: 5.38147247671237 }, // 538.147247671237  Ah
  { durationMinutes: 7200, amps: 4.57180865401634 }, // 548.6170384819608 Ah
  { durationMinutes: 14400, amps: 2.32080362971059 }, // 556.9928711305416 Ah
];

// C = 100 Ah at 45/90/180/360 min with amps rounded to 1 dp — how a real
// fill-in would actually be stored. Unlike 30/60/120/240 (where the amps are
// already 1-dp exact and rounding is a no-op), rounding here bites.
const ROUNDED_SYNTHETIC: DischargePoint[] = [
  { durationMinutes: 45, amps: 133.3 }, // 99.975 Ah
  { durationMinutes: 90, amps: 66.7 }, // 100.05  Ah
  { durationMinutes: 180, amps: 33.3 }, // 99.9    Ah
  { durationMinutes: 360, amps: 16.7 }, // 100.2   Ah
];

describe("classifyDischargeSeries", () => {
  it("classifies an exact synthetic C/t series as derived", () => {
    const result = classifyDischargeSeries(syntheticSeries(100, [30, 60, 120, 240]));

    expect(result.provenance).toBe("derived");
    // Exact equality is safe FOR THIS SERIES ONLY: 200*30/60, 100*60/60,
    // 50*120/60 and 25*240/60 are each exactly 100 in IEEE-754. Editing the
    // durations silently invalidates this assertion, and `=== 0` must never be
    // used against real catalogue data, where LiFePO4 series reach 5.68e-15.
    expect(result.relativeSpread).toBe(0);
    expect(result.pointCount).toBe(4);
  });

  it("classifies a rounded synthetic C/t series as derived", () => {
    const result = classifyDischargeSeries(ROUNDED_SYNTHETIC);

    expect(result.provenance).toBe("derived");
    // Float residuals: 99.97500000000001 and 99.89999999999999.
    expect(result.deliveredAh[0]).toBeCloseTo(99.975, 6);
    expect(result.deliveredAh[2]).toBeCloseTo(99.9, 6);
    // (100.2 - 99.9) / median(100.0125) — the binding lower-bound constraint on
    // CONSTANT_AH_TOLERANCE: a realistic rounded fill-in sits ~3.3x under it.
    expect(result.relativeSpread).toBeCloseTo(0.002999625046869255, 12);
    expect(result.relativeSpread).toBeLessThan(CONSTANT_AH_TOLERANCE);
  });

  it("does not flag the VRLA control — real measured data stays measured", () => {
    const result = classifyDischargeSeries(VRLA_CONTROL);

    expect(result.provenance).toBe("measured");
    // The control half of the assertion: the tightest genuine VRLA series in
    // the catalogue must still sit clear of the tolerance, otherwise the
    // detector would condemn the one chemistry P15 can derive from.
    expect(result.relativeSpread).toBeGreaterThan(CONSTANT_AH_TOLERANCE);
    expect(result.relativeSpread).toBeCloseTo(0.1595, 4);
    expect(result.pointCount).toBe(5);
  });

  it("returns unknown when there are fewer than three distinct durations", () => {
    const twoPoints = classifyDischargeSeries(syntheticSeries(100, [60, 120]));
    expect(twoPoints.provenance).toBe("unknown");
    expect(twoPoints.pointCount).toBe(2);
    expect(Number.isNaN(twoPoints.relativeSpread)).toBe(true);

    // Three ROWS but only two DISTINCT durations is still unknown — pointCount
    // counts distinct durations, not array length.
    const threeRowsTwoDurations = classifyDischargeSeries([
      { durationMinutes: 60, amps: 100 },
      { durationMinutes: 60, amps: 101 },
      { durationMinutes: 120, amps: 50 },
    ]);
    expect(threeRowsTwoDurations.pointCount).toBe(2);
    expect(threeRowsTwoDurations.pointCount).toBeLessThan(MIN_POINTS_FOR_VERDICT);
    expect(threeRowsTwoDurations.provenance).toBe("unknown");
  });

  it("returns unknown, not measured, for a wide non-monotone series", () => {
    // Delivered Ah: 100 -> 150 -> 120. Spread is far above tolerance but the
    // series falls at the longest duration, so it is neither pattern.
    const result = classifyDischargeSeries([
      { durationMinutes: 60, amps: 100 },
      { durationMinutes: 120, amps: 75 },
      { durationMinutes: 240, amps: 30 },
    ]);

    expect(result.provenance).toBe("unknown");
    expect(result.relativeSpread).toBeGreaterThan(CONSTANT_AH_TOLERANCE);
  });

  it("treats the tolerance as a parameter, not a hard-coded constant", () => {
    expect(classifyDischargeSeries(ROUNDED_SYNTHETIC).provenance).toBe("derived");

    // Tightening below the series' ~0.0030 spread flips the verdict. That
    // series is not monotone, so it lands on unknown rather than measured.
    const tightened = classifyDischargeSeries(ROUNDED_SYNTHETIC, 0.001);
    expect(tightened.provenance).toBe("unknown");
    expect(tightened.relativeSpread).toBeCloseTo(0.002999625046869255, 12);
  });

  it("populates a non-empty reason on every branch", () => {
    // DR-SYN-001 (Sprint 4) quotes `reason` verbatim into an admin-facing
    // message, so a blank string would ship a blank error.
    const branches = [
      classifyDischargeSeries(syntheticSeries(100, [30, 60, 120, 240])), // derived
      classifyDischargeSeries(VRLA_CONTROL), // measured
      classifyDischargeSeries(syntheticSeries(100, [60, 120])), // unknown, too few points
      classifyDischargeSeries([
        { durationMinutes: 60, amps: 100 },
        { durationMinutes: 120, amps: 75 },
        { durationMinutes: 240, amps: 30 },
      ]), // unknown, non-monotone
    ];

    expect(branches.map((b) => b.provenance)).toEqual([
      "derived",
      "measured",
      "unknown",
      "unknown",
    ]);
    for (const branch of branches) {
      expect(branch.reason.trim().length).toBeGreaterThan(0);
    }
  });

  it("does not mutate its input", () => {
    const input: DischargePoint[] = [
      { durationMinutes: 240, amps: 25 },
      { durationMinutes: 30, amps: 200 },
      { durationMinutes: 60, amps: 100 },
    ];
    const snapshot = input.map((p) => ({ ...p }));

    const result = classifyDischargeSeries(input);

    expect(input).toEqual(snapshot);
    // Monotonicity is judged on duration-ascending order, not input order.
    expect(result.deliveredAh).toEqual([100, 100, 100]);
  });
});
