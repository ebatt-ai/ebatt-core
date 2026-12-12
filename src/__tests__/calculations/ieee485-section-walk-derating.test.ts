/**
 * EBATT-964 Sprint 3 — the optional per-period NiCd temperature multiplier `Tt`
 * in the §6.4.2 section walk and in `calculateCellSizeContributions`.
 *
 * The sprint is INERT: no production caller passes a resolver, so every test
 * below that exercises the resolver path calls the module directly. Case 1 pins
 * the no-resolver shape and floats to today's walk; the frozen chemistry suites
 * pin the same contract downstream.
 *
 * Expected figures are hand-worked from SPEC §5 Sprint 3 and the committed
 * Sprint 2 data (`resolveNicadDerating(0, "L")`), not read back out of the walk.
 */
import { describe, it, expect, vi } from "vitest";

// The modules under test carry `import 'server-only'`.
// Precedent: ieee485-section-walk-engine.test.ts:14-18.
vi.mock("server-only", () => ({}));

import {
  walkSections,
  type ResolveKt,
} from "@/lib/calculations/server/ieee485-section-walk";
import { calculateCellSizeContributions } from "@/lib/calculations/server/engine-ieee485";
import { resolveNicadDerating } from "@/lib/calculations/server/nicad/temperature";
import { period, C1, C2, resolveVrlaKt } from "./ieee485-section-walk-fixtures";

/** Kt fixed at 1 so every expected Ah figure is arithmetic, not table lookup. */
const flatKt: ResolveKt = () => ({
  kt: 1,
  floored: false,
  longEndClamped: false,
});

function lTypeZeroC(): (minutes: number) => number {
  const derating = resolveNicadDerating(0, "L");
  if (!derating) throw new Error("resolveNicadDerating(0, 'L') returned undefined");
  return derating.resolveTt;
}

describe("EBATT-964 sprint 3 — section walk Tt", () => {
  it("no resolver: keys and floats are exactly today's walk", () => {
    const walk = walkSections(C1, resolveVrlaKt);
    expect(Object.keys(walk).sort()).toEqual([
      "candidates",
      "governingSection",
      "uncorrectedAh",
    ]);
    expect(walk.uncorrectedAh).toBeCloseTo(400.0, 6);

    const multi = walkSections(C2, resolveVrlaKt);
    expect(Object.keys(multi).sort()).toEqual([
      "candidates",
      "governingSection",
      "uncorrectedAh",
    ]);
    for (const candidate of multi.candidates) {
      expect(Object.keys(candidate).sort()).toEqual([
        "section",
        "terms",
        "uncorrectedAh",
      ]);
      expect("ratedAh" in candidate).toBe(false);
      for (const term of candidate.terms) {
        expect(Object.keys(term).sort()).toEqual([
          "Kt",
          "deltaAmps",
          "ktFloorApplied",
          "ktLongEndClampApplied",
          "periodNumber",
          "tMinutes",
          "termAh",
        ]);
        expect("Tt" in term).toBe(false);
        expect("ratedTermAh" in term).toBe(false);
      }
    }
  });

  it("L at 0 °C hand-worked vector: S* = 2, F_T = 106.77555, F_0 = 90, ratio 1.18640", () => {
    const walk = walkSections(
      [period(1, 0, 30, 100), period(2, 30, 90, -60)],
      flatKt,
      lTypeZeroC(),
    );

    // Section 1: 100 A for 30 min, Tt(30) = 1.25 (M held at 15 min is lowest).
    expect(walk.candidates[0].uncorrectedAh).toBeCloseTo(62.5, 6);
    expect(walk.candidates[0].ratedAh).toBeCloseTo(50, 6);

    // Section 2: Tt(90) = 1.211837, Tt(60) = 1.25. The spec states the sum to
    // 3 dp (106.776 Ah); the live resolver carries more digits (106.775665).
    expect(walk.candidates[1].uncorrectedAh).toBeCloseTo(106.776, 3);
    expect(walk.candidates[1].ratedAh).toBeCloseTo(90, 6);
    expect(walk.governingSection).toBe(2);
    expect(walk.uncorrectedAh).toBeCloseTo(106.776, 3);
    expect(walk.ratedAh).toBeCloseTo(90, 6);
    expect(walk.uncorrectedAh / (walk.ratedAh ?? 0)).toBeCloseTo(1.1864, 4);

    const terms = walk.candidates[1].terms;
    expect(terms[0].Tt).toBeCloseTo(1.211837, 5);
    expect(terms[0].ratedTermAh).toBeCloseTo(150, 6);
    expect(terms[1].Tt).toBeCloseTo(1.25, 6);
    expect(terms[1].ratedTermAh).toBeCloseTo(-60, 6);
  });

  it("a resolver can change which section governs; ratedAh follows the new S*", () => {
    const vector = [period(1, 0, 30, 100), period(2, 30, 60, -40)];
    const ttStep = (minutes: number): number => (minutes <= 30 ? 2 : 1);

    const flat = walkSections(vector, flatKt);
    expect(flat.candidates[0].uncorrectedAh).toBeCloseTo(50, 6);
    expect(flat.candidates[1].uncorrectedAh).toBeCloseTo(80, 6);
    expect(flat.governingSection).toBe(2);

    const derated = walkSections(vector, flatKt, ttStep);
    expect(derated.candidates[0].uncorrectedAh).toBeCloseTo(100, 6);
    expect(derated.candidates[0].ratedAh).toBeCloseTo(50, 6);
    expect(derated.candidates[1].uncorrectedAh).toBeCloseTo(60, 6);
    expect(derated.candidates[1].ratedAh).toBeCloseTo(80, 6);
    expect(derated.governingSection).toBe(1);
    expect(derated.uncorrectedAh).toBeCloseTo(100, 6);
    expect(derated.ratedAh).toBeCloseTo(50, 6);
    expect(derated.candidates[0].ratedAh).toBeCloseTo(50, 6);
    expect(derated.candidates[1].ratedAh).toBeCloseTo(80, 6);
  });
});

describe("EBATT-964 sprint 3 — calculateCellSizeContributions resolveTt", () => {
  it("fills Tt on the governing section only and returns deratedCellSize", () => {
    const ttStep = (minutes: number): number => (minutes <= 30 ? 2 : 1);
    const makeVector = (): ReturnType<typeof period>[] => [
      period(1, 0, 30, 100),
      period(2, 30, 60, -200),
    ];

    const flatPeriods = makeVector();
    const flat = calculateCellSizeContributions(flatPeriods, "nicad");
    expect(Object.keys(flat).sort()).toEqual([
      "maxCumulativeCellSize",
      "worstCasePeriod",
    ]);
    // Committed NiCd Kt is 0.80 at 30 min and 0.88 at 60 min, so S1 (62.5 Ah)
    // already governs without a resolver: S2 F_0 = 113.64 - 125 = -11.36.
    expect(flat.worstCasePeriod).toBe(1);
    expect("deratedCellSize" in flat).toBe(false);

    const deratedPeriods = makeVector();
    const derated = calculateCellSizeContributions(
      deratedPeriods,
      "nicad",
      undefined,
      undefined,
      ttStep,
    );
    expect(derated.worstCasePeriod).toBe(1);
    expect(deratedPeriods[0].Tt).toBe(2);
    expect(deratedPeriods[0].cellSizeContribution).toBeGreaterThan(0);
    expect(deratedPeriods[0].cellSizeContribution).toBeCloseTo(
      derated.maxCumulativeCellSize,
      6,
    );
    expect("Tt" in deratedPeriods[1]).toBe(false);
    expect(deratedPeriods[1].cellSizeContribution).toBe(0);
    expect(derated.deratedCellSize).toBeCloseTo(
      2 * deratedPeriods[0].cellSizeContribution,
      6,
    );
    expect(derated.deratedCellSize ?? 0).toBeGreaterThanOrEqual(
      derated.maxCumulativeCellSize,
    );
  });
});
