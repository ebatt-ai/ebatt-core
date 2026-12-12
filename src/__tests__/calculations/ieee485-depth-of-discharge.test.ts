/**
 * EBATT-457 Sprint 1 — depth-of-discharge module unit suite.
 *
 * This module is INERT this sprint: nothing under src/lib, src/app or
 * src/components imports it. These tests exercise it directly. Sprint 2
 * wires it into `generateComplianceNotes`.
 */
import { describe, it, expect, vi } from "vitest";

// The module carries `import "server-only"` (depth-of-discharge.ts),
// which throws outside a react-server condition. MUST precede the import.
// Precedent: ieee485-characterization.test.ts:25.
vi.mock("server-only", () => ({}));

import {
  withdrawnAmpHours,
  evaluateDepthOfDischarge,
  MAX_DOD_WARNING_PREFIX,
} from "@/lib/calculations/server/depth-of-discharge";
import { calculateLoadAnalytics } from "@/lib/calculations/server/engine-ieee485";
import type {
  DutyCyclePeriod,
  IEEE485BatteryType,
} from "@/lib/calculations/shared/types";

/**
 * Builds a DutyCyclePeriod with only `loadAtEnd` and `duration` varying —
 * the two fields `withdrawnAmpHours` / `evaluateDepthOfDischarge` read. The
 * remaining fields are populated with neutral values so the object type-checks;
 * none of them feed the module under test.
 */
function makePeriod(
  loadAtEnd: number,
  duration: number,
  periodNumber = 1,
): DutyCyclePeriod {
  return {
    periodNumber,
    startTime: 0,
    endTime: duration,
    duration,
    loadAtStart: loadAtEnd,
    loadAtEnd,
    loadChange: 0,
    timeToEnd: 0,
    Kt: 1,
    cellSizeContribution: 0,
    cumulativeCellSize: 0,
    activeLoads: [],
    ktFloorApplied: false,
  };
}

describe("MAX_DOD_WARNING_PREFIX", () => {
  it("should be the exact prefix string §4.2 mandates", () => {
    expect(MAX_DOD_WARNING_PREFIX).toBe(
      "Depth of discharge exceeds the rated maximum",
    );
  });
});

describe("withdrawnAmpHours", () => {
  it("should derive 250/3 Ah from the pinned 500W/48V/480min production case (§2.3)", () => {
    // 500 W / 48 V = 500/48 A exactly — NOT the characterization-matrix
    // fixture's rounded literal 10.416667, which yields 83.333336 and fails
    // toBeCloseTo(83.333333, 6) by 6x (measured this sprint).
    const current = 500 / 48;
    const periods = [makePeriod(current, 480)];

    expect(withdrawnAmpHours(periods)).toBeCloseTo(250 / 3, 9);
  });
});

describe("evaluateDepthOfDischarge", () => {
  it("should not exceed VRLA's rated maxDOD for the pinned production case, by a 0.6pp margin (§2.3)", () => {
    const current = 500 / 48;
    const periods = [makePeriod(current, 480)];

    const verdict = evaluateDepthOfDischarge(periods, 120, "vrla");

    expect(verdict.achievedDod).toBeCloseTo(25 / 36, 9);
    expect(verdict.achievedDod).toBeCloseTo(0.6944, 4);
    expect(verdict.ratedMaxDod).toBe(0.7);
    expect(verdict.exceedsRated).toBe(false);
    // The 0.6 percentage-point margin the spec calls "not slack to spend"
    // (§7 constraint 2) — asserted directly rather than left implicit.
    expect(verdict.ratedMaxDod - verdict.achievedDod).toBeCloseTo(0.005556, 5);
  });

  it("should report exceedsRated true for a hand-derived deep discharge", () => {
    // Hand-derived, not read back from the engine: loadAtEnd 20A x 480min/60
    // = 160 Ah against a sizedCapacityAh of 120 -> dod 4/3 ≈ 1.333, > 0.7.
    const periods = [makePeriod(20, 480)];

    const verdict = evaluateDepthOfDischarge(periods, 120, "vrla");

    expect(verdict.achievedDod).toBeCloseTo(4 / 3, 9);
    expect(verdict.exceedsRated).toBe(true);
  });

  it("should not warn when achievedDod exactly equals ratedMaxDod (strict >, boundary)", () => {
    // loadAtEnd 10.5A x 480min/60 = 84 Ah; 84/120 = 0.7 exactly (binary-exact
    // in IEEE 754 — verified this sprint). Equality must NOT exceed.
    const periods = [makePeriod(10.5, 480)];

    const verdict = evaluateDepthOfDischarge(periods, 120, "vrla");

    expect(verdict.achievedDod).toBe(0.7);
    expect(verdict.exceedsRated).toBe(false);
  });

  it("should keep ratedMaxDod a fraction (< 1, > 0) for every chemistry (EBATT-440 convention)", () => {
    const expected: Array<[IEEE485BatteryType, number]> = [
      ["vrla", 0.7],
      ["vla", 0.8],
      ["lithium", 0.9],
      ["nicad", 0.85],
    ];
    let seen = 0;

    for (const [batteryType, expectedMaxDod] of expected) {
      const verdict = evaluateDepthOfDischarge(
        [makePeriod(1, 60)],
        1000,
        batteryType,
      );
      expect(verdict.ratedMaxDod).toBeGreaterThan(0);
      expect(verdict.ratedMaxDod).toBeLessThan(1);
      expect(verdict.ratedMaxDod).toBe(expectedMaxDod);
      seen += 1;
    }

    expect(seen).toBe(4);
  });

  it("should agree with calculateLoadAnalytics's avgCurrent x totalDurationHours (§2.5 identity)", () => {
    // avgCurrent x totalDurationHours = Σ(loadAtEnd x duration) / totalDuration
    // x (totalDuration / 60) = Σ(loadAtEnd x duration) / 60 — totalDuration
    // cancels algebraically, so this holds for any totalDuration > 0. Verified
    // by hand against engine-ieee485.ts:428-451 this sprint; not a coincidence.
    const periods = [
      makePeriod(5, 30, 1),
      makePeriod(12, 90, 2),
      makePeriod(3, 15, 3),
    ];
    const totalDuration = periods.reduce((sum, p) => sum + p.duration, 0);

    const analytics = calculateLoadAnalytics(periods, totalDuration);

    expect(withdrawnAmpHours(periods)).toBeCloseTo(
      analytics.avgCurrent * analytics.totalDurationHours,
      9,
    );
  });

  it("should guard a non-positive sizedCapacityAh rather than leak Infinity/NaN (D1)", () => {
    const periods = [makePeriod(10, 60)];

    const verdict = evaluateDepthOfDischarge(periods, 0, "vrla");

    expect(verdict.withdrawnAh).toBeCloseTo(10, 9);
    expect(verdict.achievedDod).toBe(0);
    expect(verdict.exceedsRated).toBe(false);
  });
});
