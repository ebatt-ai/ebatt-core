/**
 * EBATT-445 Sprint 1 — unit pins for the Kt long-end clamp module, in isolation
 * (ADR-020 ruling (m), option L1).
 *
 * The module under test is INERT this sprint: nothing in `src/` imports it.
 * The engine wiring is Sprint 2, and the `complianceNotes` emission is
 * Sprint 3. This suite therefore exercises `lastTabulatedKeyMinutes` and
 * `isLongEndClamped` directly and asserts no engine call, matching
 * `ieee485-sub-hour-floor.test.ts`'s sibling discipline for the short end of
 * the same table.
 */
import { describe, it, expect, vi } from "vitest";

// The module under test carries `import 'server-only'`, which throws outside
// a react-server condition. MUST precede the module import.
// Precedent: ieee485-sub-hour-floor.test.ts:22.
vi.mock("server-only", () => ({}));

import {
  lastTabulatedKeyMinutes,
  isLongEndClamped,
  LONG_END_CLAMP_NOTE,
} from "@/lib/calculations/server/tables/kt-long-end-clamp";
import {
  applySubHourFloor,
  SUB_HOUR_FLOOR_NOTE,
} from "@/lib/calculations/server/tables/kt-floor-lead-acid";
import { CAPACITY_RATING_FACTORS } from "@/lib/calculations/server/tables/kt-factors";
import { interpolateFromTable } from "@/lib/calculations/server/utils-math";
import {
  buildDutyCyclePeriods,
  calculateIEEE485BatterySize,
} from "@/lib/calculations/server/engine-ieee485";
import { walkSections } from "@/lib/calculations/server/ieee485-section-walk";
import { resolveVrlaKt } from "./ieee485-section-walk-fixtures";
import type { IEEE485BatteryType, LoadStep } from "@/lib/calculations/shared/types";

const CHEMISTRIES = [
  "vrla",
  "vla",
  "lithium",
  "nicad",
] as const satisfies readonly IEEE485BatteryType[];

/**
 * Reaches the module through the untyped JS boundary, the way
 * `ieee485-sub-hour-floor.test.ts`'s local `drifted` helper does. Declared
 * locally: the identically-shaped seam in `ieee485-chemistry-drift.test.ts`
 * is not exported.
 */
const drifted = (raw: string) => raw as unknown as IEEE485BatteryType;

describe("EBATT-445 Sprint 1 — Kt long-end clamp module (ADR-020 L1)", () => {
  describe("lastTabulatedKeyMinutes", () => {
    it.each(CHEMISTRIES)(
      "returns %s's actual largest table key, not a hard-coded literal",
      (batteryType) => {
        const expected = Math.max(
          ...Object.keys(CAPACITY_RATING_FACTORS[batteryType]).map(Number),
        );
        expect(lastTabulatedKeyMinutes(batteryType)).toBe(expected);
      },
    );

    describe("untyped boundary — throws rather than inventing a boundary", () => {
      it.each(["unknown-chemistry", "__proto__"])(
        "throws for %s",
        (raw) => {
          // "__proto__" pins the own-property guard: bracket lookup on an
          // inherited key returns a truthy value through a naive `!table`
          // check, which would otherwise yield Math.max() === -Infinity and
          // report every duration as clamped.
          expect(() => lastTabulatedKeyMinutes(drifted(raw))).toThrow(
            /no capacity rating factor table/,
          );
        },
      );
    });
  });

  describe("isLongEndClamped — boundary (D1), strictly greater than", () => {
    it.each(CHEMISTRIES)(
      "%s: false at the table's last key, true just past it",
      (batteryType) => {
        expect(isLongEndClamped(batteryType, 480)).toBe(false);
        expect(isLongEndClamped(batteryType, 480.1)).toBe(true);
      },
    );

    it("clamps a long vrla duration and does not clamp a short one", () => {
      expect(isLongEndClamped("vrla", 1440)).toBe(true);
      expect(isLongEndClamped("vrla", 30)).toBe(false);
    });
  });

  describe("LONG_END_CLAMP_NOTE — anti-drift", () => {
    it.each(CHEMISTRIES)(
      "names %s's actual last table key inside the note text",
      (batteryType) => {
        expect(LONG_END_CLAMP_NOTE).toContain(
          String(lastTabulatedKeyMinutes(batteryType)),
        );
      },
    );
  });

  describe("LONG_END_CLAMP_NOTE — content", () => {
    it("states the held-value fact, the direction, and the governing column", () => {
      expect(
        LONG_END_CLAMP_NOTE.startsWith(
          "Capacity rating factor held at the table's last measured point:",
        ),
      ).toBe(true);
      expect(LONG_END_CLAMP_NOTE).toContain("OVERSTATES");
      expect(LONG_END_CLAMP_NOTE).toContain("governing section");
      expect(LONG_END_CLAMP_NOTE).toContain("t-to-section-end");
      // Section-scoped, not whole-cycle-scoped (spec §2.7): a 10-hour duty
      // cycle whose governing section ends inside its first hour does NOT
      // emit this note, so the note must not claim otherwise.
      expect(LONG_END_CLAMP_NOTE).not.toContain("duty cycles longer than");
    });
  });

  describe("disjointness — the long-end clamp and the sub-hour floor never both fire", () => {
    it("sweeps vrla durations 1..600 plus the boundaries and finds no overlap", () => {
      const durations = [
        ...Array.from({ length: 600 }, (_, i) => i + 1),
        59.9,
        60,
        480,
        480.1,
      ];
      for (const durationMinutes of durations) {
        // `applySubHourFloor` must be handed the raw interpolated table value
        // exactly once (engine-ieee485.ts:42-52) — never a value already
        // touched by the long-end clamp, which would compare a value against
        // itself and make `floored` false forever.
        const tableKt = interpolateFromTable(
          CAPACITY_RATING_FACTORS.vrla,
          durationMinutes,
        );
        const { floored } = applySubHourFloor("vrla", durationMinutes, tableKt);
        const clamped = isLongEndClamped("vrla", durationMinutes);
        expect(floored && clamped).toBe(false);
      }
    });
  });
});

/**
 * EBATT-445 Sprint 3 — `complianceNotes` emission (ADR-020 ruling (m), option
 * L1). The module-level pins above prove the table math; these prove the
 * disclosure actually reaches `IEEE485Result.complianceNotes` through the
 * engine, keyed per governing section like the sub-hour floor's own emission
 * suite (`ieee485-floor-notice-surface-guard.test.ts`).
 */

/**
 * One DC load in KILOWATTS over `[startTime, endTime)`. Mirrors
 * `ieee485-floor-notice-surface-guard.test.ts`'s `dcLoad` — duplicated here
 * rather than imported across the `scripts/`↔`calculations/` test-tree
 * boundary, which has no precedent in this repo.
 */
function dcLoad(
  id: number,
  powerKw: number,
  startTime: number,
  endTime: number,
): LoadStep {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: (powerKw * 1000) / 48,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `${powerKw} kW over ${startTime}-${endTime} min`,
  };
}

/** 48 V VRLA at 25 °C with a 1.15 design margin. */
function sizeVrla(loads: LoadStep[]) {
  const r = calculateIEEE485BatterySize(loads, "vrla", 25, 1.15, 48);
  expect(r, "engine returned null").not.toBeNull();
  return r!;
}

/**
 * Governing-section positive leg's fixture (case 4). Mirrors
 * `ieee485-floor-notice-surface-guard.test.ts`'s proven `INCREASING_LOADS`
 * shape (0.48 kW for 30 min, then a step up) with the endpoint extended past
 * 480 minutes.
 */
const GOVERNING_LAST_LOADS: LoadStep[] = [
  dcLoad(1, 0.48, 0, 30),
  dcLoad(2, 9.6, 30, 600),
];

/**
 * Governing-section negative leg's fixture (case 5). Mirrors the guard's
 * proven `D3_LOADS` shape (9.6 kW for 30 min, then a step down) with the
 * endpoint extended past 480 minutes — the spec's own literal fixture, also
 * RA-4's fixture (spec §8.A).
 */
const GOVERNING_FIRST_LOADS: LoadStep[] = [
  dcLoad(1, 9.6, 0, 30),
  dcLoad(2, 0.48, 30, 600),
];

/**
 * Both disclosures fire on the same duty cycle (case 7): an increasing
 * two-period profile whose governing (last) section contains one term keyed
 * under 60 minutes (floors) and one keyed past 480 minutes (clamps).
 */
const BOTH_DISCLOSURES_LOADS: LoadStep[] = [
  dcLoad(1, 0.2, 0, 500),
  dcLoad(2, 0.6, 500, 540),
];

describe("EBATT-445 Sprint 3 — complianceNotes emission (ADR-020 L1)", () => {
  it("discloses the long-end clamp for a 600-minute single-period cycle, and only past 480 minutes", () => {
    const long = sizeVrla([dcLoad(1, 0.5, 0, 600)]);
    const short = sizeVrla([dcLoad(1, 0.5, 0, 480)]);

    expect(long.complianceNotes).toContain(LONG_END_CLAMP_NOTE);
    expect(long.complianceNotes).toHaveLength(4);
    // Prefix equality, not retyped literals — the first three notes are
    // unchanged from the 480-minute case.
    expect(long.complianceNotes.slice(0, 3)).toEqual(short.complianceNotes);
  });

  it("does not disclose it for a single-period 480-minute cycle", () => {
    const r = sizeVrla([dcLoad(1, 0.5, 0, 480)]);
    expect(r.complianceNotes).not.toContain(LONG_END_CLAMP_NOTE);
    expect(r.complianceNotes).toHaveLength(3);
  });

  it("required cell capacity: 150 Ah at 600 min vs 120 Ah at 480 min (PRODUCTION_LOAD shape)", () => {
    // 500 W / 48 V = 10.416667 A; Kt held at 1.000 (clamped at the table's
    // last key); 10.416667 A x 10 h = 104.16667 Ah; x 1.25 aging x 1.15
    // margin x 1.0 temperature = 149.7917 -> Math.ceil = 150. Matches
    // ADR-020's own live production probe pin (:39-44) and Sprint 1's
    // already-verified 480-minute/120 Ah production pin
    // (ieee485-characterization.test.ts:108). Reuses the exact 0.5 kW / 48 V
    // VRLA shape — not a new load magnitude.
    const long = sizeVrla([dcLoad(1, 0.5, 0, 600)]);
    const short = sizeVrla([dcLoad(1, 0.5, 0, 480)]);
    expect(long.requiredCellCapacity).toBe(150);
    expect(short.requiredCellCapacity).toBe(120);
  });

  it("governing-section positive leg: clamps when the LAST section governs and runs past 480 min", () => {
    const r = sizeVrla(GOVERNING_LAST_LOADS);
    expect(r.worstCasePeriod).toBe(2);
    expect(r.periods[0].ktLongEndClampApplied).toBe(true);
    expect(r.periods[1].ktLongEndClampApplied).toBe(true);
    expect(r.longEndClampApplied).toBe(true);
    // EBATT-448 (P27): both governing-section terms (t=600, t=570) exceed
    // 480 minutes, past where the envelope band ever applies, so the floor
    // does not also fire — isolates this leg from the combined-disclosure
    // case. (Pre-EBATT-448 this held because neither term was under 60
    // minutes; the widened [5,480] band makes that no longer the operative
    // reason — see that file's Leg D, which uses this exact fixture shape
    // to guard the same invariant from the note's side.)
    expect(r.subHourFloorApplied).toBe(false);
    expect(r.complianceNotes).toContain(LONG_END_CLAMP_NOTE);
    expect(r.complianceNotes).not.toContain(SUB_HOUR_FLOOR_NOTE);
  });

  it("governing-section negative leg: a 600-minute cycle need not disclose the long end at all", () => {
    const r = sizeVrla(GOVERNING_FIRST_LOADS);
    expect(r.worstCasePeriod).toBe(1);
    expect(r.periods[0].ktLongEndClampApplied).toBe(false);
    expect(r.longEndClampApplied).toBe(false);
    expect(r.subHourFloorApplied).toBe(true);
    expect(r.complianceNotes).toContain(SUB_HOUR_FLOOR_NOTE);
    expect(r.complianceNotes).not.toContain(LONG_END_CLAMP_NOTE);
  });

  it("mandatory falsification: GOVERNING_FIRST_LOADS really does clamp outside S*, non-vacuously", () => {
    // Without this, the negative leg above would pass identically for a
    // fixture that never clamps anywhere. Mirrors
    // ieee485-floor-notice-surface-guard.test.ts's "Leg B falsification".
    const { periods } = buildDutyCyclePeriods(GOVERNING_FIRST_LOADS, "vrla", 48);
    const walk = walkSections(periods, resolveVrlaKt);
    expect(walk.governingSection).toBe(1);
    const term = walk.candidates[1].terms.find((t) => t.periodNumber === 1);
    expect(term?.tMinutes).toBe(600);
    expect(term?.ktLongEndClampApplied).toBe(true);
  });

  it("both disclosures together: one governing-section term floors, another clamps", () => {
    const r = sizeVrla(BOTH_DISCLOSURES_LOADS);
    expect(r.longEndClampApplied).toBe(true);
    expect(r.subHourFloorApplied).toBe(true);
    expect(r.complianceNotes).toHaveLength(5);
    const floorIndex = r.complianceNotes.indexOf(SUB_HOUR_FLOOR_NOTE);
    const clampIndex = r.complianceNotes.indexOf(LONG_END_CLAMP_NOTE);
    expect(floorIndex).toBeGreaterThanOrEqual(0);
    expect(clampIndex).toBeGreaterThan(floorIndex);
  });
});
