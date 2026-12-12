/**
 * EBATT-446 Sprint 5 (P25) — pins for `resolveClassEnvelopeKt` and
 * `AGGREGATE_CONSERVATIVE_CURVE`: resolution and fallback behaviour.
 *
 * Cases 7 and 8 are written against the SHIPPED behaviour of
 * `resolveClassEnvelopeKt`, not SPEC.md §5 Sprint 5's literal wording.
 * `envelopeAt` (kt-class-envelope-resolve.ts:92-100) is exact-match-only —
 * there is no per-class interpolation. Any duration off the 13-point grid,
 * for ANY class including "unknown", falls through to the aggregate curve
 * identically (kt-class-envelope-resolve.ts:21-48). Confirmed by the Sprint 3
 * reviewer (docs/reviews/EBATT-446-sprint3-review-20260827T055617Z.md MEDIUM-1)
 * and by direct read of the shipped source this sprint.
 */
import { describe, expect, it, vi } from "vitest";

// The module under test carries `import 'server-only'`, which throws outside
// a react-server condition. MUST precede the module import.
// Precedent: ieee485-sub-hour-floor.test.ts:17-23.
vi.mock("server-only", () => ({}));

import {
  AGGREGATE_CONSERVATIVE_CURVE,
  resolveClassEnvelopeKt,
} from "@/lib/calculations/server/tables/kt-class-envelope-resolve";

// Precomputed running-minimum repair of AGGREGATE_CONSERVATIVE_CURVE, hand
// derived from the shipped curve (only t=10 and t=45 move, both down).
const MONOTONE_REPAIRED: Readonly<Record<number, number>> = {
  5: 0.1336,
  10: 0.1698,
  15: 0.1698,
  30: 0.2955,
  45: 0.4879,
  60: 0.4879,
  90: 0.6452,
  120: 0.6857,
  180: 0.7981,
  240: 0.8419,
  300: 0.8775,
  360: 0.9210,
  480: 1.0000,
};

describe("EBATT-446 Sprint 5 — resolveClassEnvelopeKt resolution and fallback", () => {
  it("case 1: a measured cell resolves to its own bound", () => {
    const result = resolveClassEnvelopeKt("ST", 30);
    expect(result.kt).toBe(0.5093);
    expect(result.basis).toBe("measured");
  });

  it("case 2: \"unknown\" resolves to the aggregate curve for every grid duration", () => {
    for (const t of [5, 10, 15, 30, 45, 60, 90, 120, 180, 240, 300, 360, 480]) {
      const result = resolveClassEnvelopeKt("unknown", t);
      expect(result.kt).toBe(AGGREGATE_CONSERVATIVE_CURVE[t]);
      expect(result.basis).toBe("aggregate");
    }
  });

  it("case 3: an absent cell (OPzV@45) falls back to the aggregate, not a neighbour", () => {
    const result = resolveClassEnvelopeKt("OPzV", 45);
    expect(result.kt).toBe(0.5190);
    expect(result.basis).toBe("aggregate");
    expect(result.kt).not.toBe(0.2480); // OPzV@30
    expect(result.kt).not.toBe(0.4212); // OPzV@60
    expect(result.kt < 0.2480 || result.kt > 0.4212).toBe(true); // not between OPzV's own neighbours
  });

  it("case 4: the aggregate curve is non-monotone at 10->15 and 45->60", () => {
    expect(AGGREGATE_CONSERVATIVE_CURVE[10]).toBeGreaterThan(
      AGGREGATE_CONSERVATIVE_CURVE[15],
    );
    expect(AGGREGATE_CONSERVATIVE_CURVE[45]).toBeGreaterThan(
      AGGREGATE_CONSERVATIVE_CURVE[60],
    );
  });

  it("case 5: opts.monotone is opt-in, reported, and moves values only down", () => {
    const unrepaired = resolveClassEnvelopeKt("unknown", 10);
    expect(unrepaired.kt).toBe(0.2315);
    expect(unrepaired.monotoneRepairApplied).toBe(false);

    const repaired = resolveClassEnvelopeKt("unknown", 10, { monotone: true });
    expect(repaired.kt).toBe(0.1698);
    expect(repaired.monotoneRepairApplied).toBe(true);

    for (const t of Object.keys(MONOTONE_REPAIRED).map(Number)) {
      const withRepair = resolveClassEnvelopeKt("unknown", t, { monotone: true });
      const withoutRepair = resolveClassEnvelopeKt("unknown", t);
      expect(withRepair.kt).toBe(MONOTONE_REPAIRED[t]);
      expect(withRepair.kt).toBeLessThanOrEqual(withoutRepair.kt);
    }
  });

  it("case 6: no extrapolation past 480 minutes, for any class", () => {
    for (const cls of ["OPzV", "MR2-MAX", "MR2", "ST", "T12V", "unknown"] as const) {
      for (const t of [600, 1440]) {
        expect(resolveClassEnvelopeKt(cls, t).kt).toBe(1.0);
      }
    }
  });

  it("case 7: no extrapolation below 5 minutes -- clamps to the AGGREGATE's 5-minute bound, not the named class's own", () => {
    const result = resolveClassEnvelopeKt("ST", 1);
    expect(result.kt).toBe(0.1336); // AGGREGATE_CONSERVATIVE_CURVE[5]
    expect(result.basis).toBe("aggregate");
    expect(result.kt).not.toBe(0.1969); // ST's own 5-minute bound (kt-class-envelope.ts:121)
  });

  it("case 8: a named class at a non-grid duration resolves class-independently, via the aggregate curve", () => {
    const named = resolveClassEnvelopeKt("OPzV", 200);
    const unknown = resolveClassEnvelopeKt("unknown", 200);
    expect(named.kt).toBe(unknown.kt);

    expect(named.kt).toBeGreaterThan(AGGREGATE_CONSERVATIVE_CURVE[180]);
    expect(named.kt).toBeLessThan(AGGREGATE_CONSERVATIVE_CURVE[240]);

    // Rules out accidental per-class interpolation: OPzV's own bracket
    // (OPzV@180 0.7616 -> OPzV@240 0.8358) implies ~0.788775, which is a
    // different value from the aggregate result asserted above.
    expect(Math.abs(named.kt - 0.788775)).toBeGreaterThan(0.0001);

    const before = resolveClassEnvelopeKt("unknown", 190).kt;
    const at = resolveClassEnvelopeKt("unknown", 200).kt;
    const after = resolveClassEnvelopeKt("unknown", 210).kt;
    expect(before).toBeLessThan(at);
    expect(at).toBeLessThan(after);
  });

  it("case 9: \"unknown\" is not the most conservative class", () => {
    const unknownAt15 = resolveClassEnvelopeKt("unknown", 15).kt;
    expect(unknownAt15).toBe(0.1698);
    expect(unknownAt15).toBeGreaterThan(0.1343); // OPzV@15 (kt-class-envelope.ts:80)
  });
});
