/**
 * Regression pin for EBATT-396 / #502 — the momentary load must sit at the END
 * of the IEEE 485 duty cycle, not at t=0.
 *
 * This is the only test in the repo that runs `buildDutyCycleFromSummary` into
 * the REAL `calculateIEEE485BatterySize` with nothing mocked. The reporter's
 * scenario sized at 2,771 Ah when the model placed the 25 kW momentary pulse at
 * t=0; with the pulse at the end of the discharge the engine's Kt weighting
 * discounts it and the answer matches the deterministic calculator.
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'`, which throws outside a
// react-server condition. Precedent: dc-system-golden.test.ts:24.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { buildDutyCycleFromSummary } from "@/lib/calculations/shared/duty-cycle-builder";
import type { LoadStep } from "@/lib/calculations/shared/types";

/** The reporter's inputs from #502, verbatim. */
const REPORTER_SCENARIO = {
  totalLoadWatts: 1500,
  autonomyMinutes: 480,
  systemVoltage: 110,
  momentaryLoadWatts: 25000,
  momentaryDurationSeconds: 60,
  loadType: "dc" as const,
};

const BATTERY_TYPE = "vrla";
const TEMPERATURE_C = 25;
const DESIGN_MARGIN = 1.15;

/**
 * Sizing the reporter got from the AI path before the #502 fix. Retained under
 * its own name as the HISTORICAL regression figure — it is what the pulse-at-t=0
 * model produced, and the `.not.toBe` guard below still reads it.
 *
 * It is no longer what the pulse-at-t=0 duty cycle sizes at: see
 * `BUGGY_PATH_CAPACITY_AH`. EBATT-437 Sprint 3 replaced the single-section walk
 * that produced 2771 with IEEE 485 §6.4.2's section method.
 */
const REGRESSION_VALUE_AH = 2771;

/**
 * What the pulse-at-t=0 duty cycle sizes at TODAY, under the section method.
 *
 * EBATT-437 Sprint 3 moved this 2771 -> 163. EBATT-448 (P27) moves it again,
 * 163 -> 161: the envelope band widens to [5,480], so P2's t=479 term (inside
 * the governing section) now takes the envelope (0.9994273), not the shipped
 * table (0.999947) — SPEC §3.1. Derived by hand from the shipped tables and
 * the envelope curve — never read back from the engine (this file's fixtures
 * are falsifiable by construction, per
 * `ieee485-characterization-matrix.test.ts:20-24`):
 *
 *   base I = 1500 W / 110 V = 13.636364 A   pulse I = 25000 W / 110 V = 227.272727 A
 *   time points {0, 1, 480} → P1 = [0,1) ΔI = +240.909091
 *                             P2 = [1,480) ΔI = −227.272727
 *   S=1 ends at t=1:   P1 t=1   Kt=0.1336 (sub-hour floor, unmoved by EBATT-448)
 *                      F_1 = 240.909091 × (1/60) ÷ 0.1336   =    30.053529
 *   S=2 ends at t=480: P1 t=480 Kt=1.0        → +1927.272727
 *                      P2 t=479 Kt=0.9994273 → −1815.433635
 *                      F_2 = 111.839092
 *   F = max = 111.839092 (S* = 2)
 *   → ceil(111.839092 × 1.0 temp × 1.25 aging × 1.15 margin) = ceil(160.769) = 161
 *
 * The 17× drop from 2771 is the defect being fixed, not a new one: 2771
 * charged the 25 kW pulse across the entire 8-hour discharge and then
 * discarded the drop back to base load. 161 charges it for the one minute it
 * runs.
 */
const BUGGY_PATH_CAPACITY_AH = 161;
/**
 * Sizing for the same inputs, with the momentary pulse correctly at the end.
 *
 * EBATT-419 moved this 176 -> 198. #502's subject — pulse placement — is
 * unchanged and still guarded (the 2,771 Ah non-vacuity case below is
 * unaffected, because with the pulse at t=0 every period is keyed >= 60 min).
 * What moved is the pulse period itself: at t=479..480 its `timeToEnd` is
 * 1 min, so the sub-hour VRLA floor caps its Kt 0.287 -> 0.1336 and
 * raises the sized capacity. Ratified by ADR-016 (ruling l.i).
 *
 * NOTE for P11/P15: this is the concrete counter-example to the "floor cannot
 * bite on multi-period pins today" claim — it bites now, without the section
 * method, whenever a load ends inside the final hour of the duty cycle.
 *
 * EBATT-448 (P27): UNCHANGED at 198. S* = 2 keys P1 at t=480 (Kt=1.0,
 * unmoved — the 480-min anchor is unchanged, SPEC §3.4) and P2 at t=1
 * (Kt=0.1336, the sub-hour floor's low-end clamp, unmoved — sub-60 values are
 * byte-identical to pre-EBATT-448 per SPEC §3.2). Neither governing-section
 * term sits in the widened [60,480) band, so the governing section's
 * pre-ceiling total is unchanged EXACTLY (shift = 0.000000 Ah). The
 * NON-governing S=1 candidate does move — its t=479 term now takes the
 * envelope instead of the shipped table, a +0.0814 Ah shift — but S=1 does
 * not govern, so the ceiling still lands on 198 either way.
 */
const EXPECTED_CAPACITY_AH = 198;

describe("IEEE 485 momentary-load placement (#502)", () => {
  const loads = buildDutyCycleFromSummary(REPORTER_SCENARIO);
  const result = calculateIEEE485BatterySize(
    loads,
    BATTERY_TYPE,
    TEMPERATURE_C,
    DESIGN_MARGIN,
    REPORTER_SCENARIO.systemVoltage,
  );

  it("sizes the reporter's scenario at 198 Ah, not the 2,771 Ah regression", () => {
    // UNMOVED by EBATT-437 Sprint 3, and that is load-bearing. Every load
    // change in this duty cycle is POSITIVE (base load starts, then the pulse
    // adds on top at t=479), so the last section is the largest: S* = N = 2,
    // and with S* = N the section-scoped t equals the old cycle-scoped
    // timeToEnd for both periods. The section method leaves this row alone.
    // (The title said "176 Ah" until Sprint 3; the constant has been 198 since
    // EBATT-419 — a stale title, not a moved pin.)
    expect(result).not.toBeNull();
    expect(result!.requiredCellCapacity).toBe(EXPECTED_CAPACITY_AH);
    expect(result!.requiredCellCapacity).not.toBe(REGRESSION_VALUE_AH);
    expect(result!.worstCasePeriod).toBe(2);
  });

  it("pins the derating factors the 198 Ah figure depends on", () => {
    // Guards the pin against a silent BATTERY_SPECS.vrla or Kt-table edit.
    expect(result!.agingFactor).toBe(1.25);
    expect(result!.temperatureFactor).toBe(1);
  });

  it("places the momentary step in the final minute of the discharge", () => {
    expect(loads).toHaveLength(2);
    expect(loads[0]).toMatchObject({ startTime: 0, endTime: 480 });
    expect(loads[1]).toMatchObject({ startTime: 479, endTime: 480 });
  });

  it("still sizes differently when the momentary load sits at t=0 (161 Ah under the section method)", () => {
    // Non-vacuity guard: proves the assertions above detect the bug rather than
    // passing for free. Hand-built to match what the model used to emit.
    //
    // EBATT-437 Sprint 3 re-pinned this arm 2771 -> 163. EBATT-448 (P27) moves
    // it again, 163 -> 161 (its t=479 term now takes the envelope — see
    // BUGGY_PATH_CAPACITY_AH's docblock above). The guard's SUBJECT is
    // unchanged and still holds: pulse placement changes the answer (198 at
    // the end vs 161 at t=0), so #502's fix is still falsifiable here. What
    // changed is the magnitude of the mis-sizing, and its DIRECTION — 2771
    // oversized 14×, whereas the section method now sizes the misplaced pulse
    // BELOW the correct answer. That is expected: at t=0 the 25 kW pulse is
    // followed by a large negative step which §6.5 carries with its sign, and
    // the section it dominates is only one minute long.
    const buggyLoads: LoadStep[] = [
      { ...loads[0] },
      { ...loads[1], startTime: 0, endTime: 1, duration: 1 },
    ];

    const buggy = calculateIEEE485BatterySize(
      buggyLoads,
      BATTERY_TYPE,
      TEMPERATURE_C,
      DESIGN_MARGIN,
      REPORTER_SCENARIO.systemVoltage,
    );

    expect(buggy!.requiredCellCapacity).toBe(BUGGY_PATH_CAPACITY_AH);
    expect(buggy!.requiredCellCapacity).not.toBe(EXPECTED_CAPACITY_AH);
    // The historical figure is no longer produced by any path.
    expect(buggy!.requiredCellCapacity).not.toBe(REGRESSION_VALUE_AH);
  });
});

describe("IEEE 485 multi-event momentary loads (EBATT-962 Sprint 1, #3185)", () => {
  const T1_LOADS = buildDutyCycleFromSummary({
    totalLoadWatts: 2500,
    autonomyMinutes: 480,
    systemVoltage: 108,
    loadType: "dc",
    momentaryEvents: [
      { label: "50 A trip", amps: 50, startMinute: 0, durationSeconds: 60 },
      { label: "100 A close", amps: 100, startMinute: 479, durationSeconds: 60 },
    ],
  });

  const result = calculateIEEE485BatterySize(
    T1_LOADS,
    "vrla",
    TEMPERATURE_C,
    DESIGN_MARGIN,
    108,
  );

  it("keeps every event as its own step at its stated minute", () => {
    expect(T1_LOADS).toHaveLength(3);
    expect(T1_LOADS.map((l) => l.startTime)).toEqual([0, 0, 479]);
    expect(T1_LOADS.map((l) => l.endTime)).toEqual([480, 1, 480]);
  });

  it("sizes the multi-event cycle to a finite positive capacity", () => {
    expect(result).not.toBeNull();
    expect(Number.isFinite(result!.requiredCellCapacity)).toBe(true);
    expect(result!.requiredCellCapacity).toBeGreaterThan(0);
  });

  it("cuts the engine periods at 0, 1 and 479 minutes", () => {
    expect(result!.periods.map((p) => p.startTime)).toEqual([0, 1, 479]);
  });
});
