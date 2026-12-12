/**
 * EBATT-432 — chemistry drift on the IEEE 485 engine.
 *
 * Authored in Sprint 1 to characterize the DEFECT (#715); **flipped in Sprint 4
 * to pin the FIX**. The `Kt === 1` pins that recorded #715 are gone — every
 * drifted-key leg below now asserts a named throw from `getTableKtFactor`
 * (engine-ieee485.ts:45-60). The four known-chemistry controls are byte-for-byte
 * what Sprint 1 wrote; that they still pass is the evidence the throw did not
 * become over-broad.
 *
 * Why the old pins were the defect, kept for the record: Kt is a divisor
 * (engine-ieee485.ts:193), so the old `return 1.0` on a table miss was larger
 * than every value in the shipped tables and therefore yielded the SMALLEST
 * battery of any chemistry — the least conservative possible answer, produced
 * silently.
 *
 * #715 was LATENT because the two chemistry paths behaved differently and never
 * shared a verb. After Sprint 4 they do share one — both throw the same named
 * `Error` from the same place:
 *   - `calculateIEEE485BatterySize` used to CRASH with a `TypeError` on an
 *     unknown key (`BATTERY_SPECS` has no entry and the deref at :350 was
 *     unguarded). It now throws the named Error from :57 first — see case 5.
 *   - `buildDutyCyclePeriods` used to RETURN NORMALLY carrying the drifted Kt.
 *     That exported silent path is now CLOSED (cases 1-4).
 *
 * Discipline, unchanged: an expected value here may only be edited while citing
 * an EBATT-432 item (or its successor spec). Editing one without that citation
 * converts a detected regression into an accepted one.
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'` (engine-ieee485.ts:7), which throws
// outside a react-server condition. MUST precede the engine import.
// Precedent: ieee485-characterization.test.ts:22-25.
vi.mock("server-only", () => ({}));

import {
  buildDutyCyclePeriods,
  calculateIEEE485BatterySize,
} from "@/lib/calculations/server/engine-ieee485";
import type {
  IEEE485BatteryType,
  LoadStep,
} from "@/lib/calculations/shared/types";

const SYSTEM_VOLTAGE = 48;

/**
 * One continuous DC load of 500 W held for `durationMinutes`.
 *
 * `power` is in KILOWATTS — `convertLoadToDCCurrent` multiplies by 1000
 * (engine-ieee485.ts:98), so 500 W is `0.5`. Writing `power: 500` would ask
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

/**
 * The drift EBATT-432 is about to make impossible. The double cast is what lets
 * this suite compile both BEFORE Sprint 3 (the parameters are `string`) and
 * AFTER it (they are `IEEE485BatteryType`), so the pins below survive the type
 * change unedited and only Sprint 4's BEHAVIOUR change shows up as a diff.
 * The compile-time fence lives in ieee485-chemistry-union-compile-fence.test.ts,
 * added in Sprint 4 — do NOT add `@ts-expect-error` here.
 */
const drifted = (raw: string) => raw as unknown as IEEE485BatteryType;

describe("buildDutyCyclePeriods — Kt value leg @ 60 min", () => {
  // The four controls exist to make the drifted case DISCRIMINATING: without a
  // real table value to compare against, `Kt === 1` proves nothing. 60 min is
  // the only duration used for value assertions in this item — see the 480-min
  // case below for why.
  // Hoisted and explicitly typed, NOT inlined into `it.each`: an inline case
  // array widens to `[string, number]`, which would hand a `string` to the
  // engine below and break the compile once Sprint 3 retypes the parameter to
  // `IEEE485BatteryType` — falsifying this file's own docblock at :71-79.
  // `IEEE485BatteryType` is assignable to today's `string` parameter, so this
  // compiles both before and after that change. Same reason at SIZING_CONTROLS.
  const KT_CONTROLS: ReadonlyArray<[IEEE485BatteryType, number]> = [
    // EBATT-448 (P27): the envelope band widens to [5,480]. EBATT-804 Sprint 4
    // then adds "vla" to FLOORED_CHEMISTRIES, so the 60-minute row takes the
    // VLA OPzS envelope (0.3468333333333333), never the shipped table (0.833)
    // and never the VRLA aggregate (0.4879). Lithium and nicad remain outside
    // FLOORED_CHEMISTRIES and are unaffected — this is exactly the chemistry
    // gate this file exists to pin.
    ["vrla", 0.4879],
    ["vla", 0.3468333333333333],
    ["lithium", 0.96],
    ["nicad", 0.88],
  ];
  it.each(KT_CONTROLS)(
    "%s @ 60 min → Kt %s (envelope bound where floored, else catalogue table)",
    (chemistry, expectedKt) => {
      const { periods } = buildDutyCyclePeriods(
        [makeLoad(60)],
        chemistry,
        SYSTEM_VOLTAGE,
      );
      // Length asserted so a future harness change that splits the cycle is
      // caught, rather than silently reading the wrong period.
      expect(periods).toHaveLength(1);
      // `toBeCloseTo(…, 6)` matches ieee485-characterization-matrix.test.ts:128:
      // 60 min is an INTERIOR grid point, so `interpolateFromTable` computes it
      // as y1 + (y2 − y1) × logRatio rather than reading it, and the sum is not
      // bit-exact.
      expect(periods[0].Kt).toBeCloseTo(expectedKt, 6);
    },
  );

  // THE FIX (EBATT-432 Sprint 4). `getTableKtFactor` (engine-ieee485.ts:40-62)
  // used to answer a table miss with `if (!table) return 1.0;` — the
  // no-derating value, larger than all four controls above, and Kt is a divisor
  // at :193, so an unknown key produced the smallest battery of the five. That
  // branch now throws the named Error at :57-59 instead, and the Sprint 1 pin
  // that recorded `Kt === 1` here is gone with it.
  //
  // The Sprint 1 assertion that made "returns rather than crashes" explicit is
  // DELETED: this exported silent path is closed, so there is no longer a
  // non-throwing outcome to record. `"VRLA"` stays because the
  // miss is case-sensitive — the correct chemistry in the wrong case drifts
  // exactly like a typo, and must be rejected exactly like one.
  it.each([["unknown-chemistry"], ["VRLA"]])(
    "drifted %s @ 60 min now throws instead of returning Kt 1 (EBATT-432, #715 fixed)",
    (raw) => {
      expect(() =>
        buildDutyCyclePeriods([makeLoad(60)], drifted(raw), SYSTEM_VOLTAGE),
      ).toThrow(/no capacity rating factor table/);
    },
  );
});

describe("buildDutyCyclePeriods — sub-hour flag leg @ 30 min", () => {
  // A drifted key can no longer reach the floor lookup at all: `getTableKtFactor`
  // throws at engine-ieee485.ts:57 BEFORE `applySubHourFloor` is called at :151,
  // so `SUB_HOUR_CAPACITY_FRACTION_FLOOR` (kt-floor-lead-acid.ts:91-101) is never
  // consulted for one. `applySubHourFloor` deliberately still returns
  // `{floored: false}` on a miss (kt-floor-lead-acid.ts:122) and must NOT gain a
  // throw — for `vla`/`nicad`/`lithium` the absence of a floor is legitimate
  // domain state, not drift (EBATT-432 SPEC §4.5).
  //
  // `ktFloorApplied` is still asserted on the control: `floored` flows
  // engine-ieee485.ts:170 → :339 → generateComplianceNotes:296, so a suppressed
  // flag silently deletes the EBATT-419 customer-visible disclosure. A
  // value-only suite misses that half.
  it("vrla @ 30 min → Kt 0.2955 with the floor disclosed", () => {
    const { periods } = buildDutyCyclePeriods(
      [makeLoad(30)],
      "vrla",
      SYSTEM_VOLTAGE,
    );
    expect(periods).toHaveLength(1);
    expect(periods[0].Kt).toBe(0.2955);
    expect(periods[0].ktFloorApplied).toBe(true);
  });

  // Before Sprint 4 a drifted key returned Kt 1 here with `ktFloorApplied`
  // false: 1.0 / 0.2955 = 3.384, so it was 3.38× optimistic against the control
  // above and said nothing about it. It now throws before either value exists.
  it.each([["unknown-chemistry"], ["VRLA"]])(
    "drifted %s @ 30 min now throws instead of suppressing the floor disclosure (EBATT-432)",
    (raw) => {
      expect(() =>
        buildDutyCyclePeriods([makeLoad(30)], drifted(raw), SYSTEM_VOLTAGE),
      ).toThrow(/no capacity rating factor table/);
    },
  );
});

describe("buildDutyCyclePeriods — 480 min was never a discriminator (EBATT-432 §2.5)", () => {
  // All four chemistries clamp to 1.0 at 480 min (kt-factors.ts:27,40,53,66), so
  // a 480-minute VALUE assertion between two known chemistries proves nothing —
  // it passes identically whatever the table says. That is why every value
  // assertion in this item uses 60 min and every flag assertion uses 30; this
  // block is pinned so nobody reaches for 480 later.
  //
  // Sprint 4 changed what 480 min shows: `vrla` still returns Kt 1, but the
  // drifted key now throws, so the two are no longer indistinguishable here.
  // The block name says "was never" because the ORIGINAL point stands — the
  // 1.0 the drifted key used to return was the table-miss fallback, not the
  // 480-min clamp, and no value assertion at 480 could tell those apart.
  it("vrla returns Kt 1 at 480 min while a drifted key throws", () => {
    const known = buildDutyCyclePeriods(
      [makeLoad(480)],
      "vrla",
      SYSTEM_VOLTAGE,
    );
    expect(known.periods[0].Kt).toBe(1);

    expect(() =>
      buildDutyCyclePeriods(
        [makeLoad(480)],
        drifted("unknown-chemistry"),
        SYSTEM_VOLTAGE,
      ),
    ).toThrow(/no capacity rating factor table/);
  });
});

describe("calculateIEEE485BatterySize — the entry door throws deliberately (EBATT-432)", () => {
  // `BATTERY_SPECS[batteryType]` at :324 is still `undefined` for a drifted key
  // and is still NOT guarded — spec §5.0 D2 decided against adding a second
  // guard there. It does not need one: the entry point assigns `batterySpec` at
  // :324 without dereferencing it, then calls `buildDutyCyclePeriods` at :329,
  // which now throws the NAMED Error from getTableKtFactor:57. So :350
  // (`.agingFactor`) and :367 (`.efficiency`) are never reached, and the
  // observable failure changed from an anonymous V8 `TypeError` to a message
  // that names the chemistry. That change of verb IS this sprint's user-facing
  // content, so both legs assert it.
  //
  // D2's honest limit, recorded rather than branched around (spec §5.0): a
  // degenerate duty cycle producing ZERO periods would skip the Kt lookup
  // entirely and still reach :350 with a `TypeError`. `ieee485InputSchema`'s
  // refine forbids that shape on the public API door, so it is unreachable
  // there; it is not unreachable from a direct in-process call.
  //
  // NOTE for anyone editing these: do NOT collapse this into
  // `expect(fn).not.toThrow(TypeError)`. In vitest that also passes when
  // nothing throws at all, which would silently green the single most important
  // assertion in this spec. The capture form below fails loudly in that case.
  it("throws a named Error — not a TypeError — on a drifted key", () => {
    let caught: unknown;
    try {
      calculateIEEE485BatterySize(
        [makeLoad(60)],
        drifted("unknown-chemistry"),
        25,
        1.15,
        SYSTEM_VOLTAGE,
      );
    } catch (e) {
      caught = e;
    }
    // Something MUST have thrown — guards against the not.toThrow false-green.
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(TypeError);
    expect((caught as Error).message).toMatch(/no capacity rating factor table/);
  });

  // The `agingFactorOverride` variant used to be a SECOND crash route: the `??`
  // at :350 short-circuits, moving the first deref to `batterySpec.efficiency`
  // at :367. Both routes now terminate at the same named throw upstream, so the
  // assertion is identical — which is the point of asserting it twice.
  it("throws a named Error — not a TypeError — even with agingFactorOverride", () => {
    let caught: unknown;
    try {
      calculateIEEE485BatterySize(
        [makeLoad(60)],
        drifted("unknown-chemistry"),
        25,
        1.15,
        SYSTEM_VOLTAGE,
        1.25,
      );
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(TypeError);
    expect((caught as Error).message).toMatch(/no capacity rating factor table/);
  });

  // Controls: the same entry point on real chemistries. Literals reused from
  // ieee485-characterization-matrix.test.ts:98 and :105 (asserted there via
  // :129) — deliberately not re-derived, so a divergence between the two files
  // is a real signal.
  // Hoisted and explicitly typed for the same reason as KT_CONTROLS above.
  const SIZING_CONTROLS: ReadonlyArray<[IEEE485BatteryType, number]> = [
    // EBATT-448 (P27): 19 -> 31 Ah, same reason as KT_CONTROLS above.
    ["vrla", 31],
    // EBATT-912 Sprint 3: lithium now sizes through LFP-1 (10.4167 x 1.15 /
    // 0.76 = 15.76 -> 16), not the 14 Ah section-method result.
    ["lithium", 16],
  ];
  it.each(SIZING_CONTROLS)(
    "%s @ 60 min still sizes to %i Ah",
    (chemistry, expectedAh) => {
      const r = calculateIEEE485BatterySize(
        [makeLoad(60)],
        chemistry,
        25,
        1.15,
        SYSTEM_VOLTAGE,
      );
      // The return type is `IEEE485Result | null`; guard before dereferencing,
      // matching the matrix harness at :78-82.
      expect(r).not.toBeNull();
      expect(r!.requiredCellCapacity).toBe(expectedAh);
    },
  );
});
