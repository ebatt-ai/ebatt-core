/**
 * EBATT-447 (P26) Sprint 1 — envelope subsumption below 60 minutes, the
 * equality proof.
 *
 * WHAT THIS PROVES. `resolveKtAt` (`engine-ieee485.ts:101`) now sources the
 * sub-hour VRLA `Kt` bound from the monotone-repaired
 * `AGGREGATE_CONSERVATIVE_CURVE` (`kt-class-envelope-resolve.ts`) instead of
 * the EBATT-419 floor table (`kt-floor-lead-acid.ts`). SPEC.md §3.1 states
 * the two are the SAME FUNCTION over `(0,60)` — max |Δ| = 0 — so the
 * substitution moves no number. Case 1 is that claim as an executable pin.
 *
 * THE COMPARAND IS A REPLICA, NEVER THE ENGINE. Case 1 reconstructs the
 * PRE-CHANGE path (`applySubHourFloor` over the raw table, composed from
 * exported parts — `getTableKtFactor` is module-private) and compares it
 * against the POST-CHANGE engine value. Every other case's expected value is
 * hand-written from the shipped tables, per the falsifiable-by-construction
 * convention (`ieee485-characterization-matrix.test.ts:20-24`,
 * `ieee485-momentary-regression.test.ts:48-51`). Never generated from the
 * engine under test.
 *
 * CASE 1'S EQUALITY IS STRUCTURAL, NOT A LUCKY TOLERANCE. Over `(0,45)` the
 * floor table and the monotone-repaired aggregate carry identical grid
 * points, so the same `logarithmicInterpolate` call returns the same value.
 * On `[45,60)` the floor's grid ends at 45 and `interpolateFromTable` clamps
 * high to `0.4879`; the repaired curve carries an explicit `60: 0.4879` and
 * interpolates `0.4879 -> 0.4879`, where `y2 - y1` is exactly `0` — no
 * floating-point drift is possible. Below 5 minutes both clamp low to
 * `0.1336`. Hence exact `===`, not `toBeCloseTo`.
 */
import { describe, expect, it, vi } from "vitest";

// The engine and the floor table both `import "server-only"`, which throws
// outside a react-server condition. Hoisted above the imports that reach it.
vi.mock("server-only", () => ({}));

import {
  calculateIEEE485BatterySize,
  getKtFactor,
} from "@/lib/calculations/server/engine-ieee485";
import { applySubHourFloor } from "@/lib/calculations/server/tables/kt-floor-lead-acid";
import {
  AGGREGATE_CONSERVATIVE_CURVE,
  VLA_CONSERVATIVE_CURVE,
} from "@/lib/calculations/server/tables/kt-class-envelope-resolve";
import { CAPACITY_RATING_FACTORS } from "@/lib/calculations/server/tables/kt-factors";
import { interpolateFromTable } from "@/lib/calculations/server/utils-math";
import type { IEEE485BatteryType, LoadStep } from "@/lib/calculations/shared/types";

/**
 * The PRE-CHANGE path, reassembled from exported parts — precedent:
 * `ieee485-section-walk-fixtures.ts:26-33`'s `resolveVrlaKt`.
 * `getTableKtFactor` is not exported, so the raw table value is recomputed
 * via `interpolateFromTable` over the same `CAPACITY_RATING_FACTORS` table
 * the engine itself reads.
 */
function replicaFlooredVrlaKt(tMinutes: number): { kt: number; floored: boolean } {
  const tableKt = interpolateFromTable(CAPACITY_RATING_FACTORS.vrla, tMinutes);
  return applySubHourFloor("vrla", tMinutes, tableKt);
}

/** One continuous 500 W DC load — the single-DC-load idiom, matrix guard precedent. */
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

function sizeSinglePeriod(batteryType: IEEE485BatteryType, durationMinutes: number) {
  const r = calculateIEEE485BatterySize(
    [makeLoad(durationMinutes)],
    batteryType,
    25,
    1.15,
    48,
  );
  expect(r, `engine returned null for ${batteryType} @ ${durationMinutes} min`).not.toBeNull();
  return r!;
}

describe("EBATT-447 (P26) Sprint 1 — envelope subsumption below 60 minutes", () => {
  it("case 1 — dense (0,60) sweep at 0.05-min steps: getKtFactor equals the pre-change floored resolution, exactly", () => {
    let samples = 0;
    for (let tCentiMinutes = 5; tCentiMinutes < 6000; tCentiMinutes += 5) {
      const t = tCentiMinutes / 100;
      const replica = replicaFlooredVrlaKt(t);
      const engineKt = getKtFactor("vrla", t);

      expect(engineKt, `Kt mismatch at t=${t}`).toBe(replica.kt);

      // C3 preservation, made explicit rather than assumed: both the
      // pre-change path (applySubHourFloor) and the post-change path
      // (capNotLift) classify "floored" via the identical `boundKt <
      // tableKt` comparison. Since the two `Kt` values are already proven
      // equal above, the floored classification each implies from the SAME
      // raw table value must agree too.
      const tableKt = interpolateFromTable(CAPACITY_RATING_FACTORS.vrla, t);
      const engineImpliesFloored = engineKt < tableKt;
      expect(engineImpliesFloored, `floored classification mismatch at t=${t}`).toBe(
        replica.floored,
      );
      samples++;
    }
    // Non-vacuity: a loop that silently iterated zero times would prove nothing.
    expect(samples).toBeGreaterThan(1000);
  });

  it("case 2 — the two repaired points: 10 min and 45 min differ from the raw (non-monotone) aggregate", () => {
    expect(getKtFactor("vrla", 10)).toBe(0.1698);
    expect(getKtFactor("vrla", 10)).not.toBe(AGGREGATE_CONSERVATIVE_CURVE[10]);
    expect(AGGREGATE_CONSERVATIVE_CURVE[10]).toBe(0.2315);

    expect(getKtFactor("vrla", 45)).toBe(0.4879);
    expect(getKtFactor("vrla", 45)).not.toBe(AGGREGATE_CONSERVATIVE_CURVE[45]);
    expect(AGGREGATE_CONSERVATIVE_CURVE[45]).toBe(0.519);
  });

  it("case 3 — low-end clamp: 1 min clamps to the shared 5-minute grid-start value", () => {
    expect(getKtFactor("vrla", 1)).toBe(0.1336);
  });

  it("case 4 — EBATT-448 (P27): the 60-minute discontinuity is ELIMINATED, not surviving — both sides now resolve 0.4879", () => {
    // Pre-EBATT-448 this case proved the discontinuity SURVIVED the P26
    // substitution (59.9 min envelope 0.4879 vs 60 min shipped table 0.822, a
    // 1.685x step). EBATT-448 widens the band to [5,480], so 60 minutes now
    // takes the SAME envelope value as 59.9 — the discontinuity disappears
    // because the band widened, not because the curve changed (SPEC §3.5).
    expect(getKtFactor("vrla", 59.9)).toBe(0.4879);
    expect(getKtFactor("vrla", 60)).toBe(0.4879);
  });

  it("case 5 — chemistry gate: vla resolves its OWN OPzS envelope, never the VRLA aggregate", () => {
    // EBATT-804 Sprint 4 wires "vla" into FLOORED_CHEMISTRIES. The routing
    // change is NOT a borrowing of VRLA's curve: `resolveVlaEnvelopeKt` reads
    // the committed VLA_CONSERVATIVE_CURVE (the OPzS cells) and never
    // AGGREGATE_CONSERVATIVE_CURVE (ADR-016 ruling (l.iii)).
    expect(getKtFactor("vla", 30)).toBeCloseTo(VLA_CONSERVATIVE_CURVE[30], 12);
    expect(getKtFactor("vla", 30)).not.toBe(AGGREGATE_CONSERVATIVE_CURVE[30]);
    // The shipped VLA table cell (0.728) is above the bound, so the bound wins.
    expect(getKtFactor("vla", 30)).toBeLessThan(CAPACITY_RATING_FACTORS.vla[30]);
    expect(getKtFactor("vla", 60)).toBeCloseTo(VLA_CONSERVATIVE_CURVE[60], 12);
    expect(getKtFactor("vla", 60)).not.toBe(AGGREGATE_CONSERVATIVE_CURVE[60]);
    expect(getKtFactor("vla", 60)).toBeLessThan(CAPACITY_RATING_FACTORS.vla[60]);
  });

  it("case 6 — the floored flag is still reported on a sub-hour VRLA resolution", () => {
    const r = sizeSinglePeriod("vrla", 45);
    expect(r.periods).toHaveLength(1);
    expect(r.periods[0].ktFloorApplied).toBe(true);
    expect(r.subHourFloorApplied).toBe(true);
  });
});
