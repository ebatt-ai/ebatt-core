/**
 * EBATT-407 (program item P01) — IEEE 485 behaviour matrix.
 *
 * THIS IS NOT A CORRECTNESS CLAIM. A characterization suite records what the
 * engine does TODAY across chemistry × duration × temperature × design margin,
 * so a later change to the formula surfaces as a readable table diff rather
 * than one mystery failure. Sibling file, single production case:
 * `ieee485-characterization.test.ts`.
 *
 * Several rows pin behaviour this program has already judged WRONG. Spec §2.4
 * item 1 — no derating above 25 °C — is why the 40 °C row (MATRIX #16) equals
 * the 25 °C row (#5). Spec §2.4 item 2 — the sizing arithmetic is chemistry-
 * blind once Kt clamps — is why vrla and vla both land on 120 Ah at 480 min
 * (#5 and #7). Those numbers are pinned as current behaviour, not endorsed.
 *
 * Program item P09 is the item permitted to change these numbers, and only
 * while citing the adjudicating ADR from P07. Editing an expected value here
 * without that citation is the error mode this file exists to prevent: it
 * silently converts a detected regression into an accepted one.
 *
 * Every value in the `expected` columns is a hand-written literal derived from
 * the standard's tables and the engine's stated arithmetic — never read back
 * from the engine. A matrix whose expected side is computed from the code
 * under test cannot fail (the unfalsifiable-fixture defect found in EBATT-405).
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'` (engine-ieee485.ts:7), which throws
// outside a react-server condition. MUST precede the engine import.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import type {
  IEEE485BatteryType,
  IEEE485Result,
  LoadStep,
} from "@/lib/calculations/shared/types";

const SYSTEM_VOLTAGE = 48;

/**
 * One continuous DC load of 500 W held for `durationMinutes`.
 *
 * `power` is in KILOWATTS — `convertLoadToDCCurrent` multiplies by 1000
 * (engine-ieee485.ts:46), so 500 W is `0.5`. Writing `power: 500` would ask
 * for 500 kW and inflate every row by 1000×; do not "fix" it. `current` is
 * display-only — the engine recomputes it from `power`.
 *
 * A single load spanning [0, duration] yields exactly one duty-cycle period,
 * so `periods[0].Kt` below is the whole cycle's Kt.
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

function size(
  batteryType: IEEE485BatteryType,
  durationMinutes: number,
  tempC: number,
  designMargin: number,
  agingFactorOverride?: number,
): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    [makeLoad(durationMinutes)],
    batteryType,
    tempC,
    designMargin,
    SYSTEM_VOLTAGE,
    agingFactorOverride,
  );
  expect(
    r,
    `engine returned null for ${batteryType} @ ${durationMinutes} min`,
  ).not.toBeNull();
  return r!;
}

/** [chemistry, durationMinutes, tempC, designMargin, expectedKt, expectedAh] */
type MatrixRow = [
  IEEE485BatteryType,
  number,
  number,
  number,
  number,
  number,
];

const MATRIX: MatrixRow[] = [
  // Duration sweep, VRLA. Kt from the in-repo catalogue table; 480 min hits the
  // high clamp. (EBATT-424 A4: the annex-table attribution this comment used to
  // carry names a table that does not exist — IEEE485-SOURCES.md:39-57.)
  // EBATT-419: the two sub-hour rows are no longer the catalogue table values — they are
  // capped by the conservative envelope bound (kt-floor-lead-acid.ts), which
  // lowers Kt and therefore RAISES required capacity. Ratified by ADR-016
  // (ruling l.i). The 60-min row is untouched: the boundary is a strict `<` (D1).
  ["vrla", 1, 25, 1.15, 0.1336, 2], // floored; 5-min low-end clamp (D2), was Kt 0.287 → 1 Ah
  ["vrla", 30, 25, 1.15, 0.2955, 26], // floored at the 30-min grid point, was Kt 0.711 → 11 Ah
  // EBATT-448 (P27): the envelope band widens from [5,60) to [5,480]. Both
  // rows below now take the envelope, not the shipped table — 60 min moves
  // 0.822/19 -> 0.4879/31 and 200 min moves 0.9587897/53 -> 0.8141413/62.
  // Hand-derived from AGGREGATE_CONSERVATIVE_CURVE + monotoneRepaired, SPEC §3.1/§3.3.
  ["vrla", 60, 25, 1.15, 0.4879, 31],
  ["vrla", 200, 25, 1.15, 0.8141413, 62],
  ["vrla", 480, 25, 1.15, 1.0, 120],
  // Chemistry sweep. Aging factors (battery-specs.ts, never stated in the spec):
  // vrla 1.25, vla 1.25, lithium 1.1, nicad 1.2.
  // EBATT-804 Sprint 4: vla is floored, so @60 takes its own OPzS envelope
  // (0.3468333) and the requirement moves 18 -> 44 Ah. @480 stays 1.0/120.
  ["vla", 60, 25, 1.15, 0.3468333, 44],
  ["vla", 480, 25, 1.15, 1.0, 120],
  // EBATT-912 Sprint 3: lithium left this matrix — it is sized by LFP-1, not the
  // section method. Its two rows live in the LFP describe below.
  ["nicad", 60, 25, 1.15, 0.88, 17],
  ["nicad", 480, 25, 1.15, 1.0, 115],
  // Temperature sweep, VRLA @ 480 min. EBATT-461 Sprint 3 / ADR-017 (h.1),
  // ADR-018 (k): the retired closed form `1 / (1 − 0.01 × ΔT)` is replaced by
  // IEEE 485-2020 Table 1 — tabulated/interpolated in [4.4, 25), clamped to the
  // coldest row (1.300) below 4.4 °C, flat 1.0 at and above 25 °C.
  //
  // THE 5th COLUMN IS `expectedKt` — `periods[0].Kt`, the DURATION-keyed
  // capacity rating factor and a DIVISOR. It is NOT the temperature factor and
  // it does NOT move on this sweep; only `expectedAh` (6th) does.
  //
  // THE DIRECTION IS NOT UNIFORMLY UP. The closed form and the clamp cross at
  // T ≈ 1.923 °C: above it the old form UNDERSIZED (10 °C rises 141 → 143),
  // below it the old form OVER-sized and the clamp lowers capacity (0 °C
  // 160 → 156, −20 °C 218 → 156, −40 °C 343 → 156). That is the correct
  // consequence of the owner's ADR-018 (k) ruling — IEEE 485 has no row below
  // 4.4 °C and inventing one is forbidden — and it is why the below-table
  // warning is the primary safety control on this path. Expires with
  // EBATT-461 / ADR-017 (h.1).
  ["vrla", 480, -40, 1.15, 1.0, 156], // K_temp 1.300 clamped, was 2.8571429 → 343
  ["vrla", 480, -20, 1.15, 1.0, 156], // K_temp 1.300 clamped, was 1.8181818 → 218
  ["vrla", 480, 0, 1.15, 1.0, 156], // K_temp 1.300 clamped, was 1.3333333 → 160
  ["vrla", 480, 10, 1.15, 1.0, 143], // K_temp 1.190 tabulated, was 1.1764706 → 141
  ["vrla", 480, 40, 1.15, 1.0, 120], // K_temp 1.0 at/above reference — unchanged
  // Design-margin sweep, VRLA @ 480 min — margin scales capacity linearly.
  ["vrla", 480, 25, 1.0, 1.0, 105],
  ["vrla", 480, 25, 1.25, 1.0, 131],
  ["vrla", 480, 25, 2.0, 1.0, 209],
];

describe("IEEE 485 engine — behaviour matrix (characterization)", () => {
  it.each(MATRIX)(
    "%s @ %i min, %i °C, margin %s → Kt %s, %i Ah",
    (chemistry, durationMinutes, tempC, margin, expectedKt, expectedAh) => {
      const r = size(chemistry, durationMinutes, tempC, margin);
      expect(r.periods).toHaveLength(1);
      expect(r.periods[0].Kt).toBeCloseTo(expectedKt, 6);
      expect(r.requiredCellCapacity).toBe(expectedAh);
    },
  );
  // No blanket `warnings` assertion belongs above: the −40 and −20 rows emit a
  // sub-zero derating warning (engine-ieee485.ts:194-198) and the 0 °C row does
  // not, because the guard is `temperature < 0`.
});

describe("LFP-1 lithium rows (EBATT-912 Sprint 3)", () => {
  // 60 min / 0.5 kW / 48 V @ 1.15: 10.4167 x 1.15 / 0.76 = 15.76 -> 16 Ah.
  // 480 min / 0.5 kW / 48 V @ 1.15: 83.333 x 1.15 / 0.76 = 126.1 -> 127 Ah.
  // Both take the neutral Kt 1 and carry the LFP-1 block.
  it.each([
    [60, 16],
    [480, 127],
  ])(
    "lithium @ %i min, 25 °C, margin 1.15 -> Kt 1, %i Ah",
    (durationMinutes, expectedAh) => {
      const r = size("lithium", durationMinutes, 25, 1.15);
      expect(r.periods).toHaveLength(1);
      expect(r.periods[0].Kt).toBe(1);
      expect(r.requiredCellCapacity).toBe(expectedAh);
      expect(r.lithiumSizing).toBeDefined();
      expect(r.lithiumSizing!.methodVersion).toBe("LFP-2");
    },
  );
});

describe("IEEE 485 engine — the findings each row pins", () => {
  // EBATT-424 A4/A9: a test NAME is a claim a reader takes at face value, and
  // this one attributed the interpolated points to a table that does not exist.
  it("interpolates Kt logarithmically between envelope grid points (EBATT-448)", () => {
    // EBATT-448 (P27): 200 min now resolves against the monotone-repaired
    // envelope, not the shipped table — it sits between envelope grid points
    // 180 (0.7981) and 240 (0.8419):
    //   log    → 0.7981 + 0.0438 × ln(200/180) / ln(240/180) ≈ 0.8141413
    //   linear → 0.7981 + 0.0438 × (200 − 180) / (240 − 180) = 0.8127
    // The gap between the two methods is ~1.4e-3, comfortably separated at six
    // decimals. `kt-class-envelope-resolve.ts:36` independently states this
    // same 0.814141 figure for `resolveClassEnvelopeKt("unknown", 200)`.
    const r = size("vrla", 200, 25, 1.15);
    expect(r.periods[0].Kt).toBeCloseTo(0.8141413, 6);
    expect(r.periods[0].Kt).not.toBeCloseTo(0.8127, 6);
  });

  it("the 480-minute envelope anchor is exactly 1.0, which is why the 480-min pin cannot move (SPEC §3.4)", () => {
    // Every envelope fraction is normalised to its own series' 480-minute row,
    // so AGGREGATE_CONSERVATIVE_CURVE[480] = 1.0000 by construction
    // (kt-class-envelope-resolve.ts:92), and the shipped vrla table is also 1.0
    // at 480 (kt-factors.ts:27). capNotLift's strict `<` therefore returns the
    // table value with floored: false — this is what makes the 120 Ah
    // production pin (MATRIX row above) and the floor-notice guard's negative
    // 480-minute leg survive the band widening. Making this assertion explicit
    // so a future re-derivation of the 480 anchor away from 1.0 fails HERE
    // first, not silently in a pin three files away.
    const r = size("vrla", 480, 25, 1.15);
    expect(r.periods[0].Kt).toBe(1.0);
    expect(r.periods[0].ktFloorApplied).toBe(false);
  });

  it("applies no high-temperature derating today", () => {
    // Spec §2.4 item 1. A 40 °C room sizes identically to a 25 °C one even
    // though elevated temperature shortens service life.
    const r25 = size("vrla", 480, 25, 1.15);
    const r40 = size("vrla", 480, 40, 1.15);
    expect(r40.temperatureFactor).toBe(r25.temperatureFactor);
    expect(r40.requiredCellCapacity).toBe(r25.requiredCellCapacity);
    // ONLY those two fields match — do not "tighten" this into a toEqual, it
    // fails: tempMarginAdjustment is 1 vs 1.015 (:280-281) and complianceNotes
    // has 3 vs 4 entries (:209 adds a note whenever temperature !== 25).
    expect(r40.tempMarginAdjustment).not.toBe(r25.tempMarginAdjustment);
  });

  it("sizes vrla and vla identically at 480 min today", () => {
    // Spec §2.4 item 2. Exactly two inputs make them equal: Kt(480) clamps to
    // 1.0 in both tables, and both chemistries declare agingFactor 1.25.
    const vrla = size("vrla", 480, 25, 1.15);
    const vla = size("vla", 480, 25, 1.15);
    expect(vla.periods[0].Kt).toBe(vrla.periods[0].Kt);
    expect(vla.agingFactor).toBe(vrla.agingFactor);
    expect(vla.requiredCellCapacity).toBe(vrla.requiredCellCapacity);
    // Not deep-equal: effectiveEfficiency is declared per chemistry and never
    // read by the sizing arithmetic, so it differs while the answer does not.
    expect(vla.effectiveEfficiency).not.toBe(vrla.effectiveEfficiency);
  });

  it("lifts nicad @ 480 min back to 115 Ah across the integer boundary", () => {
    const r = size("nicad", 480, 25, 1.15);
    const raw =
      r.uncorrectedCellSize *
      r.temperatureFactor *
      r.agingFactor *
      r.designMargin;
    // In exact arithmetic (500/48) × 8 × 1.2 × 1.15 is exactly 115, so it is
    // tempting to call the ceiling a no-op here. In IEEE-754 it is not: each
    // factor rounds at or below its decimal value, the product lands a hair
    // BELOW 115, and Math.ceil lifts it back. The exact literal is carried in
    // the assertion message rather than pinned, so drift within "still below
    // 115" is readable without failing — but the line below IS a deliberate pin
    // on strictly-below: a change that lifted `raw` to exactly 115 fails here
    // even though the Ah answer would be unchanged. That is intended.
    expect(raw).toBeLessThan(115);
    expect(
      r.requiredCellCapacity,
      `pre-ceiling capacity was ${raw} Ah`,
    ).toBe(115);
  });

  it("still routes agingFactorOverride into the sizing arithmetic (#638)", () => {
    // ceil(83.3333… × 1.0 × 1.5 × 1.15) = 144. Without the override this exact
    // row is MATRIX #5 at 120 Ah, so the 24 Ah gap is the parameter's effect.
    const r = size("vrla", 480, 25, 1.15, 1.5);
    expect(r.agingFactor).toBe(1.5);
    expect(r.requiredCellCapacity).toBe(144);
  });
});
