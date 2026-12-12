/**
 * EBATT-419 Sprint 3 — unit pins for the sub-hour lead-acid floor, in isolation.
 *
 * RETIRED FROM THE LIVE PATH as of EBATT-448 Sprint 3 (DP-66). `applySubHourFloor`
 * is no longer reachable from `engine-ieee485.ts` — the class envelope
 * (`kt-class-envelope-resolve.ts`) governs `[5,480]` for `vrla` there instead.
 * The assertions below are RETAINED, unmodified, as historical-bound coverage:
 * `applySubHourFloor` itself is untouched by the retirement (its exports and
 * behaviour are byte-identical to before), so every pin here still holds. The
 * "envelope subsumes the retired floor" block at the end of this file is the
 * new, additive assertion that makes the retirement safe rather than merely
 * green — it proves the envelope now returns what this floor used to.
 *
 * Values asserted here are the committed ones from
 * `docs/architecture-status/EBATT-419-sub-hour-floor.md` §2. Shipped comparison
 * values are DERIVED via `interpolateFromTable` rather than hard-coded, because
 * the 45-minute shipped value is interpolated (there is no 45 key in
 * `kt-factors.ts`) and a literal would be a second source of truth.
 */
import { describe, it, expect, vi } from "vitest";

// The module under test carries `import 'server-only'`, which throws outside a
// react-server condition. MUST precede the module import.
// Precedent: ieee485-characterization.test.ts:22-25.
vi.mock("server-only", () => ({}));

import {
  applySubHourFloor,
  FLOORED_CHEMISTRIES,
  SUB_HOUR_BOUNDARY_MINUTES,
  SUB_HOUR_CAPACITY_FRACTION_FLOOR,
  SUB_HOUR_FLOOR_NOTE,
} from "@/lib/calculations/server/tables/kt-floor-lead-acid";
import { CAPACITY_RATING_FACTORS } from "@/lib/calculations/server/tables/kt-factors";
import { interpolateFromTable } from "@/lib/calculations/server/utils-math";
import { resolveClassEnvelopeKt } from "@/lib/calculations/server/tables/kt-class-envelope-resolve";
import type { IEEE485BatteryType } from "@/lib/calculations/shared/types";

/**
 * EBATT-432 Sprint 2 — the chemistry drift this program is making impossible.
 * The double cast lets the drifted-key leg below compile both BEFORE Sprint 3
 * (`applySubHourFloor` takes a `string`) and AFTER it (it takes
 * `IEEE485BatteryType`), so that pin survives the type change unedited.
 * Declared locally: the identically-shaped seam in
 * `ieee485-chemistry-drift.test.ts:79` is not exported.
 */
const drifted = (raw: string) => raw as unknown as IEEE485BatteryType;

/** The five committed grid points, record §2. */
const COMMITTED_FLOOR: Array<[number, number]> = [
  [5, 0.1336],
  [10, 0.1698],
  [15, 0.1698],
  [30, 0.2955],
  [45, 0.4879],
];

/** Today's shipped `vrla` Kt at a duration, log-interpolated as the engine does. */
const shippedVrlaKt = (durationMinutes: number): number =>
  interpolateFromTable(CAPACITY_RATING_FACTORS.vrla, durationMinutes);

describe("EBATT-419 sub-hour lead-acid floor", () => {
  describe("committed grid points", () => {
    it.each(COMMITTED_FLOOR)(
      "floors vrla at %i min to the committed value %f",
      (durationMinutes, expectedFloor) => {
        const result = applySubHourFloor(
          "vrla",
          durationMinutes,
          shippedVrlaKt(durationMinutes),
        );
        expect(result.kt).toBe(expectedFloor);
        expect(result.floored).toBe(true);
      },
    );

    it("ships exactly the five committed key/value pairs", () => {
      expect(SUB_HOUR_CAPACITY_FRACTION_FLOOR.vrla).toEqual(
        Object.fromEntries(COMMITTED_FLOOR),
      );
    });

    it("is monotone non-decreasing across its keys", () => {
      // Cut C's entire reason for existing over the raw per-duration cut is
      // monotonicity: a capacity fraction cannot fall as duration rises against
      // a fixed anchor. An unpinned invariant is one a later value edit breaks
      // silently.
      // EBATT-432 Sprint 2: the `!`s anticipate Sprint 3 making this table
      // `Partial<Record<IEEE485BatteryType, …>>`, which types `.vrla` as
      // possibly-undefined. They are safe rather than hopeful because
      // "declares vrla as the only floored chemistry" below asserts
      // `Object.keys(SUB_HOUR_CAPACITY_FRACTION_FLOOR)` equals `["vrla"]` — if
      // the key ever disappears, that test fails first.
      const durations = Object.keys(SUB_HOUR_CAPACITY_FRACTION_FLOOR.vrla!)
        .map(Number)
        .sort((a, b) => a - b);
      const values = durations.map(
        (d) => SUB_HOUR_CAPACITY_FRACTION_FLOOR.vrla![d],
      );
      for (let i = 1; i < values.length; i++) {
        expect(values[i]).toBeGreaterThanOrEqual(values[i - 1]);
      }
    });
  });

  describe("boundary (D1) — strictly less than 60 minutes", () => {
    it("floors at 59.9 min, clamped to the 45-minute key", () => {
      const result = applySubHourFloor("vrla", 59.9, shippedVrlaKt(59.9));
      expect(result.floored).toBe(true);
      expect(result.kt).toBe(0.4879);
    });

    it("does NOT floor at 60.0 min and returns tableKt unchanged", () => {
      const tableKt = shippedVrlaKt(60);
      const result = applySubHourFloor("vrla", 60, tableKt);
      expect(result.floored).toBe(false);
      expect(result.kt).toBe(tableKt);
      expect(result.kt).toBe(0.822);
    });

    it("exports the boundary it enforces", () => {
      expect(SUB_HOUR_BOUNDARY_MINUTES).toBe(60);
    });
  });

  describe("short end (D2) — clamp below 5 minutes, never extrapolate", () => {
    it.each([1, 0.5])(
      "clamps vrla at %f min to the 5-minute floor entry",
      (durationMinutes) => {
        const result = applySubHourFloor(
          "vrla",
          durationMinutes,
          shippedVrlaKt(durationMinutes),
        );
        expect(result.kt).toBe(0.1336);
        expect(result.floored).toBe(true);
      },
    );
  });

  describe("chemistry scope", () => {
    // EBATT-432 Sprint 2: split from one four-case `it.each`. The three real
    // chemistries assert a TABLE MISS; the drifted key asserts a key miss on a
    // chemistry that is not even a member of the type. Merging them conflated
    // two different facts, and the merged array inferred as `string[]`, which
    // stops compiling once Sprint 3 narrows `applySubHourFloor`.
    //
    // EBATT-804 Sprint 4: `applySubHourFloor` is table-driven over the RETIRED
    // `SUB_HOUR_CAPACITY_FRACTION_FLOOR`, which stays `vrla`-only. So `vla`
    // still has no floor entry here even though it is now in
    // `FLOORED_CHEMISTRIES` — that gate admits it to the live envelope in
    // `resolveKtAt`, not to this historical table.
    const UNFLOORED_CHEMISTRIES = [
      "vla",
      "nicad",
      "lithium",
    ] as const satisfies readonly IEEE485BatteryType[];

    it.each(UNFLOORED_CHEMISTRIES)(
      "leaves %s untouched at 30 min",
      (batteryType) => {
        const tableKt = 0.5;
        const result = applySubHourFloor(batteryType, 30, tableKt);
        expect(result.kt).toBe(tableKt);
        expect(result.floored).toBe(false);
      },
    );

    it("leaves a drifted key untouched at 30 min", () => {
      const tableKt = 0.5;
      const result = applySubHourFloor(
        drifted("unknown-chemistry"),
        30,
        tableKt,
      );
      expect(result.kt).toBe(tableKt);
      expect(result.floored).toBe(false);
    });

    it("floors vrla and vla, while the retired floor table stays vrla-only", () => {
      // EBATT-804 Sprint 4 lifts DP-39 for the envelope gate only: `vla` joins
      // FLOORED_CHEMISTRIES, but the retired floor table it was never in stays
      // a one-key record (this is the guard `ieee485-floor-notice-surface-guard`
      // keeps asserting).
      expect(FLOORED_CHEMISTRIES).toEqual(["vrla", "vla"]);
      expect(Object.keys(SUB_HOUR_CAPACITY_FRACTION_FLOOR)).toEqual(["vrla"]);
    });
  });

  describe("(D5) a cap, never a lift", () => {
    it("returns a tableKt already below the floor unchanged", () => {
      const result = applySubHourFloor("vrla", 30, 0.1);
      expect(result.kt).toBe(0.1);
      expect(result.floored).toBe(false);
    });
  });

  describe("direction — the floor only ever raises required capacity", () => {
    it.each(COMMITTED_FLOOR)(
      "floor at %i min is strictly below the shipped vrla value",
      (durationMinutes, floorValue) => {
        // Kt is a divisor, so a LOWER Kt means a HIGHER required capacity. If a
        // floor value were >= the shipped value it could reduce capacity,
        // inverting this item's entire purpose.
        expect(floorValue).toBeLessThan(shippedVrlaKt(durationMinutes));
      },
    );
  });

  describe("disclosure note", () => {
    it("is non-empty, names the conservative envelope bound and names ADR-016", () => {
      expect(SUB_HOUR_FLOOR_NOTE.length).toBeGreaterThan(0);
      expect(SUB_HOUR_FLOOR_NOTE).toMatch(/conservative envelope bound/i);
      expect(SUB_HOUR_FLOOR_NOTE).toContain("ADR-016");
    });
  });

  describe("EBATT-448 Sprint 3 (DP-66) — the envelope subsumes the retired floor", () => {
    it.each(COMMITTED_FLOOR)(
      "envelope subsumes the retired floor at %i min (EBATT-448 Sprint 3, DP-66)",
      (tMinutes, expected) => {
        // The live path no longer reaches applySubHourFloor. What the retired floor
        // returned over [5,45], the class envelope must now return itself —
        // otherwise retirement is a silent behaviour change, not a refactor.
        expect(
          resolveClassEnvelopeKt("unknown", tMinutes, { monotone: true }).kt,
        ).toBeCloseTo(expected, 7);
      },
    );
  });
});
