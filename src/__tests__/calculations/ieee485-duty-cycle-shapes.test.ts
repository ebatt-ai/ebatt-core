/**
 * EBATT-414 (program item P13) — IEEE 485 duty-cycle SHAPE characterization.
 *
 * EBATT-407's matrix covers duration × chemistry × temperature × design margin,
 * but each of its cases is a single load step, so two shipped defects are
 * invisible there. This file adds the shape axis so that when the arithmetic is
 * corrected the change is a readable diff, not an unmeasurable claim — which is
 * exactly what EBATT-437 Sprint 3 made of it for the D-rows.
 *
 * MIXED STATUS, read per row. The D-rows are now a CORRECTNESS claim, ruled by
 * ADR-015. The L1 row is still a characterization pin — what the engine
 * produces today, not what is right.
 *
 * - D1–D3 (decreasing) were KNOWN-WRONG pending item **P11** (`#697`). **P11
 *   has now landed** (EBATT-437 Sprint 3): P07 answered (f), the answer is
 *   `adr/ADR-015-section-method-adjudication.md`, and the corrected values are
 *   encoded below. They are no longer "what the engine produces today" — they
 *   are what ADR-015 rules, quoted from
 *   `docs/architecture-status/EBATT-415-section-walk.md` (the `"floored"`
 *   column, per ruling (f.v)).
 * - L1 (long duration) is STILL KNOWN-WRONG pending item **P15** (`#705`): the
 *   Kt table ends at 480 min and the lookup clamps past it. No corrected value
 *   may be encoded for L1 until P07 answers (k).
 * - C1 (flat) and C2 (increasing) are CONTROLS: **P11 must leave them
 *   unchanged**, and does. They are what make this suite demonstrate
 *   shape-dependence rather than merely record numbers, and what proves the
 *   §6.4.2 correction is scoped to the shapes that were wrong.
 *
 * This file is edited by exactly two later items — P11 (done) then P15 — and
 * deleted by neither. P15 moves every row, controls included, because it
 * re-derives the Kt table all rows read.
 *
 * Every expected value is a hand-written literal derived from the shipped Kt
 * table and the engine's stated arithmetic — never read back from the engine. A
 * fixture whose expected side is computed from the code under test cannot fail
 * (the unfalsifiable-fixture defect from EBATT-405, restated at
 * `ieee485-characterization-matrix.test.ts:20-24`).
 *
 * A decreasing-profile pin already exists and is NOT duplicated here: see
 * `ieee485-momentary-regression.test.ts` (the pulse-placement guard —
 * `EXPECTED_CAPACITY_AH` 198, and the pulse-at-t=0 non-vacuity case that
 * EBATT-437 Sprint 3 re-pinned from 2771 to 163). That one guards a fixed bug;
 * these pinned an open one until Sprint 3 closed it.
 */
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'` (engine-ieee485.ts:7), which throws
// outside a react-server condition. MUST precede the engine import.
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import type { IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";

const SYSTEM_VOLTAGE = 48;
const BATTERY_TYPE = "vrla";
const TEMPERATURE_C = 25;
const DESIGN_MARGIN = 1.15;

/**
 * One duty-cycle step. `power` is KILOWATTS — `convertLoadToDCCurrent`
 * multiplies by 1000 (engine-ieee485.ts:46), so 2.4 kW is `2.4`. Writing
 * `power: 2400` would ask for 2400 kW and inflate the row 1000×.
 *
 * Consecutive non-overlapping steps yield exactly one period per step, because
 * a period's load is the sum of the loads active at its start.
 */
function step(
  id: number,
  powerKw: number,
  startTime: number,
  endTime: number,
): LoadStep {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: (powerKw * 1000) / SYSTEM_VOLTAGE, // display-only; engine recomputes
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `${powerKw} kW [${startTime},${endTime}]`,
  };
}

function size(loads: LoadStep[]): IEEE485Result {
  const r = calculateIEEE485BatterySize(
    loads,
    BATTERY_TYPE,
    TEMPERATURE_C,
    DESIGN_MARGIN,
    SYSTEM_VOLTAGE,
  );
  expect(r, "engine returned null").not.toBeNull();
  return r!;
}

/**
 * Asserts the §6.4.2 SECTION signature, replacing `expectVacuousAfterFirst`
 * (the `#697` vacuity signature this suite pinned before EBATT-437 Sprint 3).
 *
 * The two are mutually exclusive, which is the point: the old helper asserted
 * that every period after the FIRST is zeroed regardless of shape, because the
 * engine discarded negative steps. This one asserts that the sizing is governed
 * by section `S*`, that at least one period INSIDE `S*` carries a NEGATIVE
 * contribution (ADR-015 (f.ii) — signs are carried, not clamped), and that only
 * periods OUTSIDE `S*` are zeroed. A shape-blind engine cannot satisfy it.
 */
function expectSectionGoverned(r: IEEE485Result, sStar: number): void {
  // `worstCasePeriod` is S*, a COUNT of periods (ADR-015 `:713`).
  expect(r.worstCasePeriod).toBe(sStar);

  const inside = r.periods.slice(0, sStar);
  expect(
    inside.some((p) => p.cellSizeContribution < 0),
    "no negative contribution inside S* — signs are being clamped (#697)",
  ).toBe(true);

  for (const p of r.periods.slice(sStar)) {
    // Outside S*: no term exists in the governing section. Sprint 4 renders
    // `cumulativeCellSize` as `—` here, never `0.00` (ADR-015 D2).
    expect(p.cellSizeContribution).toBe(0);
    expect(p.cumulativeCellSize).toBe(0);
  }
}

describe("IEEE 485 duty-cycle shape characterization (EBATT-414)", () => {
  it("D1 — decreasing 4.8 kW/1 min → 2.4 kW/479 min sizes at 576 Ah under the section walk", () => {
    // EBATT-448 (P27): 577 -> 576 Ah. The envelope band widens to [5,480], so
    // P2's t=479 term now takes the envelope (0.9994273), not the shipped
    // table (0.999947) — SPEC §3.1.
    // Section 1 ends at t=1: F_1 = 12.475050 (unmoved — t=1 already took the
    // envelope pre-EBATT-448). Section 2 ends at t=480 and re-evaluates BOTH
    // periods at section-scoped durations —
    //   P1: +100 A × 480/60 ÷ Kt(480)=1.0        = +800.000000
    //   P2: −50 A × 479/60 ÷ Kt(479)=0.9994273    = −399.395400
    // F_2 = 400.604600, so S* = 2 and F = 400.604600.
    // 400.604600 × 1.0 temp × 1.25 aging × 1.15 margin = 575.87... → ceil 576.
    const r = size([step(1, 4.8, 0, 1), step(2, 2.4, 1, 480)]);
    expect(r.periods).toHaveLength(2);
    expect(r.uncorrectedCellSize).toBeCloseTo(400.6046, 6);
    expect(r.requiredCellCapacity).toBe(576);
    expectSectionGoverned(r, 2);
    // ADR-015 (D3): `worstCaseKt` is the Kt of the LARGEST term inside S*, not
    // of period S*. Here they differ — P1's term is the largest, P2's Kt is
    // 0.9994273. This assertion fails if the two are conflated.
    expect(r.worstCaseKt).toBe(1.0);
    expect(r.worstCaseKtPeriod).toBe(1);
    // EBATT-448 (P27): P2 keys at t=479, inside the widened [5,480] band, so
    // capNotLift fires (envelope 0.9994273 < table 0.999947) and the sub-hour
    // floor disclosure is appended — arity moves 3 -> 4.
    expect(r.complianceNotes).toHaveLength(4);
  });

  it("D2 — decreasing 2.88 → 0.96 → 0.24 kW sizes at 77 Ah under the section walk", () => {
    // EBATT-448 (P27) — SPEC §3.6 FINDING: this row is REDUCED by the band
    // widening, 84 -> 77 Ah (−8.3%), even though the envelope's stated purpose
    // is conservatism. `Kt` is a divisor and this section's later terms carry
    // NEGATIVE deltaA (a decreasing profile); lowering `Kt` magnifies a
    // negative term more than it magnifies the positive term at t=480 (whose
    // `Kt` does not move — the 480-min anchor is unchanged, SPEC §3.4). The
    // arithmetic is faithful to IEEE 485 §6.4.2 as ADR-015 adjudicated it — the
    // sign is carried, not clamped — so this is not a defect; it is flagged to
    // the owner per SPEC §3.6/§7.1, non-blocking, mandatory-to-surface.
    // S=1/S=2 are unmoved (both keyed under 60 min, already envelope-sourced
    // pre-EBATT-448): 37.425150 / −2.159311. S=3 is where the band widening
    // bites — P2 (t=475) and P3 (t=420) now take the envelope instead of the
    // shipped table:
    //   P1 t=480 Kt=1.0000000 (unchanged)              term = +480.000000
    //   P2 t=475 Kt 0.9997330 -> 0.9971245              term = −317.579871
    //   P3 t=420 Kt 0.9965907 -> 0.9633311              term = −108.996790
    // F_3 = 53.423339 (was 57.889450), so S* = 3 and F = 53.423339.
    // 53.423339 × 1.4375 = 76.79... → ceil 77.
    const r = size([
      step(1, 2.88, 0, 5),
      step(2, 0.96, 5, 60),
      step(3, 0.24, 60, 480),
    ]);
    expect(r.periods).toHaveLength(3);
    expect(r.uncorrectedCellSize).toBeCloseTo(53.423339, 6);
    expect(r.requiredCellCapacity).toBe(77);
    expectSectionGoverned(r, 3);
    // S* = N here, so nothing is outside the governing section and the
    // correction is carried entirely by the two negative terms.
    expect(r.periods[1].cellSizeContribution).toBeCloseTo(-317.579871, 5);
    expect(r.periods[2].cellSizeContribution).toBeCloseTo(-108.99679, 4);
  });

  it("D3 — decreasing 9.6 kW/30 min → 0.48 kW/450 min sizes at 487 Ah, governed by section 1", () => {
    // CORRECTED by EBATT-437 Sprint 3 (P11, #697), ruled by ADR-015. Was 2300.
    // The 30-minute inrush was sized as if it ran the full 480 min. Under the
    // section walk it is sized at its OWN section: S=1 ends at t=30, where the
    // EBATT-419 sub-hour floor caps Kt at 0.2955 against the table's 0.7110 —
    // ADR-015 (f.v) rules the FLOORED source, so this row takes the "floored"
    // column of the walk record, not the "table" column (which gives
    // 172.648039 / S=2 / 249). Anyone encoding 249 has read the wrong column.
    //   F_1 = 200 A × 30/60 ÷ 0.2955 = 338.409475
    //   F_2 = 172.648039  → F_1 > F_2, so S* = 1: the governing section is NOT
    //   the last one, which a running-total engine cannot produce.
    // 338.409475 × 1.4375 = 486.46... → ceil 487.
    // Source: docs/architecture-status/EBATT-415-section-walk.md, D3 row.
    const r = size([step(1, 9.6, 0, 30), step(2, 0.48, 30, 480)]);
    expect(r.periods).toHaveLength(2);
    expect(r.uncorrectedCellSize).toBeCloseTo(338.409475, 6);
    expect(r.requiredCellCapacity).toBe(487);
    expect(r.worstCasePeriod).toBe(1);
    // Period 2 is OUTSIDE S*: it has no term in the governing section. Sprint 4
    // renders this `—`, never `0.00` (ADR-015 D2).
    expect(r.periods[1].cumulativeCellSize).toBe(0);
    expect(r.periods[1].cellSizeContribution).toBe(0);
    // The floor bit INSIDE S*, keyed on the section-scoped t=30 rather than on
    // the 480-minute cycle end — so the customer-facing disclosure fires.
    expect(r.periods[0].timeToEnd).toBe(30);
    expect(r.periods[0].Kt).toBe(0.2955);
    expect(r.periods[0].ktFloorApplied).toBe(true);
    expect(r.subHourFloorApplied).toBe(true);
    expect(r.worstCaseKt).toBe(0.2955);
    expect(r.worstCaseKtPeriod).toBe(1);
    // D3 governs at S* = 1 with a single positive term, so the negative-step
    // clause of `expectSectionGoverned` does not apply; the zeroing of every
    // period after S* is asserted directly above.
  });

  it("C1 (flat control) — 2.4 kW held 480 min pins at 575 Ah", () => {
    // KNOWN-WRONG, PENDING P15 (#705): this row's Kt comes from the vrla table
    // P15 re-derives, so P15 moves it. P11 must NOT.
    // CONTROL. P11 did NOT move this row, as required: a flat profile is one
    // period, so there is exactly one section and the section walk reduces to
    // the old arithmetic. 50 A × 8 ÷ Kt(480)=1.0 = 400; × 1.4375 = 575.
    const r = size([step(1, 2.4, 0, 480)]);
    expect(r.periods).toHaveLength(1);
    expect(r.uncorrectedCellSize).toBeCloseTo(400.0, 4);
    expect(r.requiredCellCapacity).toBe(575);
    expect(r.worstCasePeriod).toBe(1); // trivial — only one section exists
  });

  it("C2 (increasing control) — 0.48 → 2.4 → 4.8 kW pins at 1002 Ah", () => {
    // EBATT-448 (P27): 954 -> 1002 Ah (+5.0%, SPEC §3.6). This row is NO
    // LONGER a P15-only control — the envelope band widening moves it too,
    // because P2 (t=60) and every S=3 term above 60 min now takes the
    // envelope rather than the shipped table. It remains a P11 CONTROL: every
    // load change is positive, so S* = N = 3 unconditionally, and the section
    // method itself did not change this row.
    // S=1 (t=60): 0.48kW's current 10A / Kt(60)=0.4879 (was table 0.822) —
    //   term = 10 × 1 / 0.4879 = 20.496003 (was 12.165450).
    // S=2 terms: 29.167274 (P1, t=120, Kt 0.6857 envelope, was table 0.908) +
    //   81.984013 (P2, t=60, Kt 0.4879 envelope, was table 0.822) = 111.151287
    //   (was 70.688232).
    // S=3 terms: 80.000000 (P1, t=480, Kt=1.0 unchanged) +
    //   290.658108 (P2, t=420, Kt 0.9965907 -> 0.9633311) +
    //   325.732899 (P3, t=360, Kt 0.992655 -> 0.9210000) = 696.391007.
    // 696.391007 × 1.4375 = 1001.06... → ceil 1002.
    const r = size([
      step(1, 0.48, 0, 60),
      step(2, 2.4, 60, 120),
      step(3, 4.8, 120, 480),
    ]);
    expect(r.periods).toHaveLength(3);
    expect(r.uncorrectedCellSize).toBeCloseTo(696.391007, 4);
    expect(r.requiredCellCapacity).toBe(1002);
    expect(r.worstCasePeriod).toBe(3);
    // Method pin: Kt(420) and Kt(360) now resolve the monotone-repaired
    // envelope (EBATT-448), not the vrla table's log interpolation between 300
    // (0.988) and 480 (1.0) min that governed pre-flip. The envelope's own
    // grid carries an exact key at 360 (0.9210) and interpolates 420 between
    // its 360/480 keys (0.9210/1.0) — this is a DIFFERENT interpolation than
    // the shipped table's, which these assertions reject via the moved value.
    expect(r.periods[1].Kt).toBeCloseTo(0.9633311, 6); // 420 min
    expect(r.periods[2].Kt).toBeCloseTo(0.921, 6); // 360 min
  });

  it("shape-dependence: D1 and C1 carry the same energy over the same 480 min yet size differently", () => {
    // NON-VACUITY. Both profiles deliver 2.4 kW for 479 of 480 minutes and
    // differ only in a 1-minute 4.8 kW head. Under #697 D1 sized at 2× C1
    // (1150 vs 575), because the head was charged across the whole cycle and
    // the drop back down was discarded. Under ADR-015's section walk the head
    // costs 1 Ah, not 575: 576 vs 575 (EBATT-448: was 577 vs 575 pre-flip — a
    // narrower margin, so check it still reads as a real difference, SPEC §8
    // non-vacuity clause). The rows still differ — a real 1-minute 4.8 kW head
    // does cost something — but by the right order of magnitude.
    // This is the assertion that STATES the correction rather than merely
    // recording it; a per-row pin alone could still pass a shape-blind engine.
    const decreasing = size([step(1, 4.8, 0, 1), step(2, 2.4, 1, 480)]);
    const flat = size([step(1, 2.4, 0, 480)]);
    expect(decreasing.requiredCellCapacity).toBe(576);
    expect(flat.requiredCellCapacity).toBe(575);
    expect(decreasing.requiredCellCapacity).not.toBe(
      flat.requiredCellCapacity,
    );
  });

  it("L1 — 2.4 kW held for 1440 min pins at 1725 Ah under the high clamp", () => {
    // RATIFIED by ADR-020 ruling (m).1 (EBATT-445, 2026-08-26). The vrla Kt
    // table ends at 480 min (kt-factors.ts:22) and interpolateFromTable
    // clamps past the last entry (utils-math.ts:40-41), so a 24-hour
    // discharge is sized at Kt = 1.0 exactly as an 8-hour one is. This is no
    // longer "known-wrong": ADR-020 ruling (m).1 adopts the held clamp
    // as-is ("Kt past 480 min remains the terminal table value, 1.000. No
    // number changes.") and ruling (m).2 forbids extrapolating the curve
    // past 480 min, here and in any successor item — any future envelope
    // work stays bounded at 480 min and does not reach this case.
    // cellSizeContribution DIVIDES by Kt (ieee485-section-walk.ts:90), so
    // the held Kt OVERSTATES required capacity here — the opposite
    // direction from #700, which is why a mixed-duration profile masks
    // both. ADR-020 (m).3/(m).4 require this hold to be disclosed, which
    // this same duty cycle now does (ktLongEndClampApplied below; the
    // complianceNotes entry itself is pinned in ieee485-long-end-clamp.test.ts).
    const r = size([step(1, 2.4, 0, 1440)]);
    expect(r.periods).toHaveLength(1);
    expect(r.periods[0].timeToEnd).toBe(1440);
    expect(r.periods[0].Kt).toBe(1.0); // the clamp itself
    expect(r.periods[0].ktLongEndClampApplied).toBe(true);
    expect(r.worstCaseKt).toBe(1.0); // same field Sprint 3's live probe asserts
    expect(r.uncorrectedCellSize).toBeCloseTo(1200.0, 4);
    expect(r.requiredCellCapacity).toBe(1725);
    expect(r.worstCasePeriod).toBe(1);
  });

  it("L1 and C1 differ by exactly the time factor, proving the clamp is flat", () => {
    // NON-VACUITY. L1 differs from C1 in exactly one input (1440 vs 480 min).
    // Kt is clamped to 1.0 at both durations, so no interpolation is involved
    // and the ratio is purely the time factor: 1440/480 = 3 and 1725/575 = 3.
    // If Kt were duration-sensitive past 480 min — which is precisely what P15
    // changes — tripling the duration would NOT triple the answer. This states
    // #705 as a falsifiable relation rather than merely recording a number.
    const long = size([step(1, 2.4, 0, 1440)]);
    const base = size([step(1, 2.4, 0, 480)]);
    expect(long.periods[0].Kt).toBe(base.periods[0].Kt);
    expect(long.requiredCellCapacity / base.requiredCellCapacity).toBe(3);
  });
});
