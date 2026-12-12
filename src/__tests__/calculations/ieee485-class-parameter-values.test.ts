/**
 * EBATT-452 Sprint 4 (P23b1) — the value suite.
 *
 * Sprint 3 (287b0c0a) threaded `cls: EnvelopeClass = "unknown"` through
 * `resolveKtAt`, `getKtFactor`, `buildDutyCyclePeriods`,
 * `calculateCellSizeContributions` and `calculateIEEE485BatterySize`, and
 * pinned it INERT — the shipped call graph never supplies a class. This file
 * proves the wiring is not merely inert but REAL: a supplied class selects a
 * different, hand-derived envelope cell, and the omitted/"unknown" default is
 * byte-identical to pre-EBATT-452 behaviour. Per spec D4, exercising the
 * parameter in a test is not an inertness violation — inertness is a property
 * of the production call graph, which this file does not touch.
 *
 * Every expected value below is a hand-written literal transcribed from the
 * shipped tables (`kt-class-envelope.ts`, `kt-class-envelope-resolve.ts`,
 * `kt-factors.ts`) — never read back from the engine. A fixture whose
 * expected side is computed from the code under test cannot fail (the
 * unfalsifiable-fixture defect recorded at
 * `ieee485-characterization-matrix.test.ts:20-24`). Do NOT import
 * `CLASS_ENVELOPE`, `AGGREGATE_CONSERVATIVE_CURVE`, `ENVELOPE_GRID`, or
 * `resolveClassEnvelopeKt` into this file.
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'` (engine-ieee485.ts:13), which throws
// outside a react-server condition. MUST precede the engine import.
vi.mock("server-only", () => ({}));

import {
  getKtFactor,
  calculateIEEE485BatterySize,
} from "@/lib/calculations/server/engine-ieee485";
import { CONSTRUCTION_CLASSES } from "@/lib/calculations/shared/construction-class";
import type { ConstructionClass } from "@/lib/calculations/shared/construction-class";
import type { LoadStep } from "@/lib/calculations/shared/types";

const SYSTEM_VOLTAGE = 48;

/**
 * `power` is in KILOWATTS — `convertLoadToDCCurrent` multiplies by 1000
 * (engine-ieee485.ts), so 500 W is `0.5`. Writing `power: 500` would ask for
 * 500 kW and inflate every row 1000x; do not "fix" it.
 */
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

describe("IEEE 485 class parameter — the default is unchanged", () => {
  it("vrla @30min, no class → 0.2955 (AGGREGATE_CONSERVATIVE_CURVE[30])", () => {
    expect(getKtFactor("vrla", 30)).toBe(0.2955);
  });

  it('vrla @30min, cls="unknown" → 0.2955, identical to the omitted call', () => {
    expect(getKtFactor("vrla", 30, "unknown")).toBe(0.2955);
    expect(getKtFactor("vrla", 30, "unknown")).toBe(getKtFactor("vrla", 30));
  });

  it("vla @60min is chemistry-blind to the class parameter (0.3468333333333333, OPzS envelope)", () => {
    // EBATT-804 Sprint 4: FLOORED_CHEMISTRIES is ["vrla","vla"]
    // (kt-floor-lead-acid.ts), so a "vla" call now resolves its OWN OPzS
    // envelope (`resolveVlaEnvelopeKt`, VLA_CONSERVATIVE_CURVE[60]) instead of
    // the shipped table. The class argument stays structurally inert: only an
    // exact "OPzS" cell bypasses the curve and no caller supplies one here, so
    // the value is identical with and without a class.
    expect(getKtFactor("vla", 60, "ST")).toBe(getKtFactor("vla", 60));
    expect(getKtFactor("vla", 60, "ST")).toBe(0.3468333333333333);
  });

  it("vrla @200min: a known class resolves class-independently off the grid", () => {
    // 200 minutes is off the 13-point envelope grid, so both calls fall
    // through to the aggregate curve via interpolateFromTable. This pins the
    // owner's option-(a) KEEP ruling (kt-class-envelope-resolve.ts:32-48) —
    // recorded here, not re-adjudicated.
    expect(getKtFactor("vrla", 200, "ST")).toBe(getKtFactor("vrla", 200));
    // True double is 0.8141412866414757, not the 7-dp display literal
    // 0.8141413 — exact toBe would be guaranteed red here.
    expect(getKtFactor("vrla", 200, "ST")).toBeCloseTo(0.8141413, 6);
    expect(getKtFactor("vrla", 200)).toBeCloseTo(0.8141413, 6);
  });
});

describe("IEEE 485 class parameter — the parameter is real", () => {
  it("vrla @30min, cls=ST → 0.5093 (measured, n=36)", () => {
    expect(getKtFactor("vrla", 30, "ST")).toBe(0.5093);
  });

  it("vrla @30min, cls=OPzV → 0.2480 (measured, n=29)", () => {
    expect(getKtFactor("vrla", 30, "OPzV")).toBe(0.248);
  });

  it("vrla @30min, cls=MR2-MAX → 0.4523 (measured, n=20)", () => {
    expect(getKtFactor("vrla", 30, "MR2-MAX")).toBe(0.4523);
  });

  it("vrla @30min, cls=MR2 → 0.4531 (insufficient-n, n=16 < MIN_SERIES_FOR_ENVELOPE 20)", () => {
    // resolveClassEnvelopeKt returns a matched cell regardless of `basis`
    // (kt-class-envelope-resolve.ts:139-141 has no insufficient-n filter), so
    // this cell is genuinely reachable here even though it is unreachable in
    // production until P23b3. Recorded, not endorsed — Q2 is the owner's to
    // rule on.
    expect(getKtFactor("vrla", 30, "MR2")).toBe(0.4531);
  });

  it("a real class moves Kt in the non-conservative direction at 30min", () => {
    // Kt is a divisor (ieee485-section-walk.ts), so a HIGHER class Kt implies
    // a SMALLER required capacity. Supplying a class therefore moves numbers
    // in the non-conservative direction at 30 min — this is the fact Q1 turns
    // on. Not described here as an improvement.
    expect(getKtFactor("vrla", 30, "ST")).toBeGreaterThan(getKtFactor("vrla", 30));
  });

  it.each([...CONSTRUCTION_CLASSES, "unknown"] as ReadonlyArray<
    ConstructionClass | "unknown"
  >)("vrla @480min, cls=%s → 1.0, class-invariant (capNotLift, floored: false)", (cls) => {
    // At 480 the envelope yields 1.0000 and the vrla table is 1.0;
    // capNotLift's strict `<` therefore returns the table value with
    // floored: false for every class — the §8.A named stop signal, asserted
    // here at unit level.
    expect(getKtFactor("vrla", 480, cls)).toBe(1.0);
  });

  it.each([30, 200, 480])(
    "engine-level: omitted vs explicit \"unknown\" trailing arg → identical requiredCellCapacity @%dmin",
    (durationMinutes) => {
      const omitted = calculateIEEE485BatterySize(
        [makeLoad(durationMinutes)],
        "vrla",
        25,
        1.15,
        SYSTEM_VOLTAGE,
      );
      const explicitUnknown = calculateIEEE485BatterySize(
        [makeLoad(durationMinutes)],
        "vrla",
        25,
        1.15,
        SYSTEM_VOLTAGE,
        undefined,
        undefined,
        "unknown",
      );

      expect(omitted).not.toBeNull();
      expect(explicitUnknown).not.toBeNull();
      expect(explicitUnknown!.requiredCellCapacity).toBe(
        omitted!.requiredCellCapacity,
      );
    },
  );
});
