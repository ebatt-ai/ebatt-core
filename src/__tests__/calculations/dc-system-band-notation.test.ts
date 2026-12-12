/**
 * ADR-017 (c.2) — the band-lookup notation, made executable (EBATT-463 Sprint 1).
 *
 * The comments at CAPACITY_RATING_BANDS and DELIVERY_COST_BANDS describe the
 * shipped `<=` predicate in its operand-swapped `>=` form, faithfully to the
 * port's `..._gte` filter. ADR-017 (c.2) retracts the earlier "wrong comment"
 * characterisation: both were correct, and what remains is a notation hazard.
 * Nothing in the tree pinned those propositions before this file — the two DCSC
 * regression suites assert numeric outputs only and never read tables.ts as
 * text, so a reword that made a comment FALSE would have shipped green
 * (SPEC §2.5, finding F5).
 *
 * HONEST SCOPE — read before adding an assertion. N-2 is DOCUMENTATION, NOT A
 * GUARD. `d <= x.max` and `x.max >= d` are the same relation with the operands
 * exchanged; that is the definition of the operators, not a property of that
 * table, so 0 disagreements is the only result it can produce for ANY table
 * whatsoever. It records what (c.2) retracts and it cannot fail. The
 * DISCRIMINATING content of this file is N-3 (the hazardous misreading is
 * genuinely not equivalent) and N-4 (which selection rule actually ships).
 *
 * EBATT-465 Sprint 3 (ADR-017 (c.3)) retired the capacity table's band
 * selection: CAPACITY_RATING_BANDS became the CAPACITY_RATING_KNOTS curve, so
 * there is no longer a `<=`/`>=` predicate on it to misread. N-1's subject was
 * therefore RETIRED, not merely moved, and N-1 now asserts the ordering
 * invariants the interpolator actually depends on — which, unlike the notation
 * equivalence, CAN fail. The notation-equivalence property itself survives
 * where it is still live: at N-2 for DELIVERY_COST_BANDS, and at N-3 for the
 * frozen historical record of what (c.2) named.
 */
import { describe, it, expect, vi } from "vitest";

// tables.ts carries `import "server-only"`, which resolves to its throwing
// error.js under vitest (no `react-server` condition). House form, mirroring
// dc-system-golden.test.ts and dc-system-characterization.test.ts.
vi.mock("server-only", () => ({}));

import {
  CAPACITY_RATING_KNOTS,
  DELIVERY_COST_BANDS,
  capacityRatingFactorFor,
  deliveryCostFactorFor,
} from "@/lib/calculations/server/dc-system/tables";
import { SHIPPED_STEP_BANDS } from "./dc-system-duration-curve";

describe("N-1 — the knot table is ordered as the interpolator requires", () => {
  it("durations strictly increase and factors strictly decrease across the four knots", () => {
    // NOT the retired notation equivalence (see the header): capacityRatingFactorFor
    // walks the knots in order and interpolates between consecutive pairs, so an
    // out-of-order or duplicated knot yields a negative span, a division by zero or
    // a silently skipped segment. Unlike N-2 this CAN fail — reorder a row and it does.
    for (let i = 1; i < CAPACITY_RATING_KNOTS.length; i++) {
      const lower = CAPACITY_RATING_KNOTS[i - 1];
      const upper = CAPACITY_RATING_KNOTS[i];
      expect(
        upper.durationMinutes,
        `knot ${i} duration ${upper.durationMinutes} does not exceed knot ${i - 1}'s ${lower.durationMinutes}`,
      ).toBeGreaterThan(lower.durationMinutes);
      expect(
        upper.factor,
        `knot ${i} factor ${upper.factor} does not fall below knot ${i - 1}'s ${lower.factor}`,
      ).toBeLessThan(lower.factor);
    }
  });
});

describe("N-2 — the same holds for the delivery bands", () => {
  it("`d <= b.max` and `b.max >= d` select the same band, and match the shipped helper", () => {
    // (c.2) rules the two sites one copy-paste family; this test treats them as one.
    for (const b of DELIVERY_COST_BANDS) {
      for (const d of [b.maxDistanceKm - 0.1, b.maxDistanceKm]) {
        const viaShipped = DELIVERY_COST_BANDS.find((x) => d <= x.maxDistanceKm);
        const viaComment = DELIVERY_COST_BANDS.find((x) => x.maxDistanceKm >= d);
        expect(viaComment, `bands disagree at ${d} km`).toBe(viaShipped);
        expect(deliveryCostFactorFor(d), `helper disagrees at ${d} km`).toBe(viaShipped?.factor);
      }
    }
  });
});

describe("N-3 — the hazardous misreading is NOT equivalent", () => {
  it("reading the predicate the other way round returns 1.3 at 90 min, not 1.25", () => {
    // RE-POINTED by EBATT-465 Sprint 3 onto SHIPPED_STEP_BANDS, the frozen copy of
    // the four rows as of a53cd004 (dc-system-duration-curve.ts:72-81). The live
    // table is a curve now, so the hazard has no live site — but (c.2)'s finding is
    // a historical record and deleting it would erase what the ruling was ABOUT.
    // Reading the predicate as `durationMinutes >= b.maxDurationMinutes` selects the
    // FIRST band (60 min -> 1.3) at 90 min, because `.find` takes the first match and
    // 90 >= 60. It is 1.3 — NOT undefined. The step rule returned 1.25 there.
    const misread = SHIPPED_STEP_BANDS.find((b) => 90 >= b.maxDurationMinutes);
    const shippedStep = SHIPPED_STEP_BANDS.find((b) => 90 <= b.maxDurationMinutes);
    expect(misread?.factor).toBe(1.3);
    expect(shippedStep?.factor).toBe(1.25);
    expect(
      misread?.factor,
      "the misreading and the step lookup agree — the hazard this file documents is gone",
    ).not.toBe(shippedStep?.factor);
  });
});

describe("N-4 — which selection rule ships", () => {
  it("capacityRatingFactorFor interpolates: 90 min -> 1.275, 180.1 min -> 1.19997", () => {
    // THE EXPIRY HAS FIRED. A03 wrote "EXPIRES WITH ADR-017 (c.3) / plan item A04 …
    // the right response is to re-pin it against the interpolated value, not to
    // delete it". A04 (EBATT-465 Sprint 3) is that item, and these are the
    // interpolated values. Authority for each: ADR-017 (c.3) via EBATT-465, D12(a),
    // the owner's ruling of 2026-09-03 anchoring 1.1 at 480 min.
    //
    // 90 min is 1.275 EXACTLY (1.3 + (90-60)/(120-60) × (1.25-1.3) = 1.3 - 0.025),
    // not the 1.2749999999999999 the spec's GA-2 states: that literal is a spec
    // error, and the already-green Sprint 2 registry ships 1.275 for this duration
    // (dc-system-duration-deviations.ts:81) under an assertion that every corrected
    // factor equals interpolatedFactorAt. Pinning GA-2's literal would ship red.
    expect(capacityRatingFactorFor(90)).toBe(1.275);
    expect(capacityRatingFactorFor(180.1)).toBe(1.1999666666666666);
    // Case 14 — no float drift AT a knot. 120 and 180 are reached through the
    // arithmetic, not a clamp, so they are the ones worth pinning under `toBe`.
    expect(capacityRatingFactorFor(120)).toBe(1.25);
    expect(capacityRatingFactorFor(180)).toBe(1.2);
  });
});

describe("N-5 — non-vacuity", () => {
  it("both tables are populated, so N-1/N-2 cannot pass by iterating nothing", () => {
    expect(CAPACITY_RATING_KNOTS.length).toBe(4);
    expect(DELIVERY_COST_BANDS.length).toBe(7);
  });
});
