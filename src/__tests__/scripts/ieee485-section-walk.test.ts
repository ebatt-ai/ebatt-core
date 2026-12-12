/**
 * EBATT-415 Sprint 4 — the falsifier for the Sprint 3 §6.4.2 section walk.
 *
 * WHY THIS FILE EXISTS: `scripts/audit/EBATT-415-section-walk.ts` is evidence that
 * ADR-015 will cite. A walk nobody can falsify is not evidence, it is an assertion.
 * This test makes it falsifiable.
 *
 * THE ORACLE RULE (spec §5 Sprint 4 requirement 1). Every expected value below is
 * one of exactly two kinds, and NOTHING here was read back from the walk's stdout:
 *
 *   (a) A literal committed by EBATT-414 — a DIFFERENT item, whose figures were
 *       hand-derived independently and which this spec is forbidden to edit (§7.4).
 *       Comparing one derivation against another item's is falsifiable, not circular.
 *       Source: `src/__tests__/calculations/ieee485-duty-cycle-shapes.test.ts`,
 *       cited below by `it()` TITLE rather than line number — line anchors in this
 *       repo go stale and have drawn reviewer findings (EBATT-427, EBATT-436).
 *   (b) A STRUCTURAL property derived from the clause text — a governing-section
 *       index, the sign of a term, a `ktSource` discriminant, a strict inequality.
 *       These hold for a whole class of correct walks and are violated by the
 *       specific defects (f.i)/(f.ii)/(f.iii) under adjudication.
 *
 * Approximate F values for the D rows appear in `docs/plans/EBATT-415-sprint4-*.md`
 * §3.3 as cross-check material. They are DELIBERATELY ABSENT here: a plan-sourced
 * D-row figure is a laundered script read-back and is a blocking review finding.
 *
 * REQUIRED RESPONSE WHEN THIS GOES RED: re-derive by hand from the clause. Update
 * `docs/architecture-status/EBATT-415-section-walk.md` AND this test in the same PR.
 * Do NOT weaken an assertion to vacuity to make it pass — no widening a
 * `toBeCloseTo` precision, no softening a strict `<` to `<=`, no deleting the
 * `"table"`-mode half of the `ktSource` case. A vacuous pin is worse than no pin.
 * NOTHING HERE IS RATIFIED: this file pins what the walk COMPUTES. Whether the walk
 * or the shipped engine is right is ruled by Sprint 5, not by a green test.
 */
import { describe, expect, it } from "vitest";

import {
  EBATT414_ROWS,
  buildPeriods,
  sectionWalk,
  type KtMode,
  type WalkResult,
} from "../../../scripts/audit/EBATT-415-section-walk";

const MODES: KtMode[] = ["table", "floored"];

/**
 * Evaluated at module scope, never inside an `it()`. The `throw` is load-bearing:
 * if a future edit renames or drops a row, the suite fails loudly instead of
 * silently testing five rows.
 */
const walk = (name: string, mode: KtMode): WalkResult => {
  const r = EBATT414_ROWS.find((x) => x.name === name);
  if (!r) throw new Error(`row ${name} missing from EBATT414_ROWS`);
  return sectionWalk(buildPeriods(r.steps), mode);
};

const W = Object.fromEntries(
  EBATT414_ROWS.map((r) => [
    r.name,
    Object.fromEntries(MODES.map((m) => [m, walk(r.name, m)])),
  ]),
) as Record<string, Record<KtMode, WalkResult>>;

const stepsOf = (w: WalkResult) => w.sections.flatMap((s) => s.steps);

describe("EBATT-415 §6.4.2 section walk", () => {
  it("imports with no CLI side-effect and a whole row table", () => {
    // The script self-guards with `process.argv[1]?.includes(...)`; under vitest
    // `argv[1]` is the worker, so importing runs no CLI. A regressed guard would
    // call main(), whose process.exit(1) path kills the worker unreadably — so
    // assert the import completed and all six rows survived.
    expect(EBATT414_ROWS).toHaveLength(6);
  });

  // CASE 1 — EBATT-414 "C1 (flat control) — 2.4 kW held 480 min pins at 575 Ah".
  it.each(MODES)("reproduces the C1 flat control in %s mode", (mode) => {
    expect(W.C1[mode].uncorrectedAh).toBeCloseTo(400.0, 4);
    expect(W.C1[mode].requiredCellCapacityAh).toBe(575);
    expect(W.C1[mode].governingSection).toBe(1);
  });

  // CASE 2 — EBATT-414 "C2 (increasing control) — 0.48 → 2.4 → 4.8 kW pins at 954 Ah".
  // 663.1777/4dp is EBATT-414's OWN precision; its exact comment value and the
  // script's control constant differ in the 8th decimal, so do not pin 6 dp here.
  it.each(MODES)("reproduces the C2 increasing control in %s mode", (mode) => {
    expect(W.C2[mode].uncorrectedAh).toBeCloseTo(663.1777, 4);
    expect(W.C2[mode].requiredCellCapacityAh).toBe(954);
    expect(W.C2[mode].governingSection).toBe(3); // the LAST section, per spec case 2
  });

  // CASE 3 — NON-VACUITY, and the reason OPERATOR CORRECTION C1 exists. Compare F
  // (uncorrectedAh) against EBATT-414's UNCORRECTED figures. Comparing against its
  // corrected 1150/690/2300 ladder would be true of today's defective engine too,
  // and so could not fail. A walk that reproduced defect (f.ii) — zeroing negative
  // ΔA terms — returns EXACTLY these bounds, so strict `<` is what discriminates.
  it.each(MODES)("sizes every D row strictly below its EBATT-414 bound in %s mode", (mode) => {
    expect(W.D1[mode].uncorrectedAh).toBeLessThan(800.0); // "D1 — decreasing 4.8 kW/1 min → 2.4 kW/479 min pins at 1150 Ah"
    expect(W.D2[mode].uncorrectedAh).toBeLessThan(480.0); // "D2 — decreasing 2.88 → 0.96 → 0.24 kW pins at 690 Ah"
    expect(W.D3[mode].uncorrectedAh).toBeLessThan(1600.0); // "D3 — decreasing 9.6 kW/30 min → 0.48 kW/450 min pins at 2300 Ah"
  });

  // CASE 3b — a running-total engine (defect f.iii) never advances past S=1; a
  // max-over-sections does. Integers only: the §3.3 F values that produced them
  // are plan content and are barred from this file.
  it("governs on the section the clause's argmax selects, not on a running total", () => {
    expect(W.D1.table.governingSection).toBe(2);
    expect(W.D1.floored.governingSection).toBe(2);
    expect(W.D2.table.governingSection).toBe(3);
    expect(W.D2.floored.governingSection).toBe(3);
    expect(W.D3.table.governingSection).toBe(2);
    expect(W.D3.floored.governingSection).toBe(1); // flips — see case 7
  });

  // CASE 4 — defect (f.ii). Asserting only `deltaAmps < 0` would still pass on a
  // walk that clamped the resulting term to zero, so assert BOTH.
  it("carries negative ΔA into the sum with its sign intact", () => {
    const negative = ["D1", "D2", "D3"].flatMap((r) =>
      MODES.flatMap((m) => stepsOf(W[r][m])).filter((s) => s.deltaAmps < 0),
    );
    expect(negative.length).toBeGreaterThan(0);
    for (const s of negative) expect(s.termAh).toBeLessThan(0);
  });

  // CASE 5 — pins the (f.v) input. The "table"-mode half is the falsifier: without
  // it, a resolveKt that ignored `mode` entirely would still pass.
  it("engages the sub-hour floor only in floored mode", () => {
    const sourcesIn = (m: KtMode) =>
      EBATT414_ROWS.flatMap((r) => stepsOf(W[r.name][m])).map((s) => s.ktSource);
    expect(sourcesIn("floored")).toContain("floor");
    expect(sourcesIn("table")).not.toContain("floor");
  });

  // CASE 6 — the high clamp. EBATT-414 pins L1 independently in
  // "L1 — 2.4 kW held for 1440 min pins at 1725 Ah under the high clamp":
  // Kt 1.0, uncorrectedCellSize 1200.0 (4 dp), requiredCellCapacity 1725, period 1.
  // Every literal below is therefore third-party, not a script read-back. 1440 min
  // exceeds the table's last key (480), so the floor cannot engage: mode-invariant.
  it.each(MODES)("clamps L1's 1440 min discharge to Kt = 1.0 in %s mode", (mode) => {
    const steps = stepsOf(W.L1[mode]);
    expect(steps).toHaveLength(1);
    expect(steps[0].tMinutes).toBe(1440);
    expect(steps[0].kt).toBe(1.0);
    expect(steps[0].ktSource).toBe("table");
    expect(W.L1[mode].uncorrectedAh).toBeCloseTo(1200.0, 4);
    expect(W.L1[mode].requiredCellCapacityAh).toBe(1725);
    expect(W.L1[mode].governingSection).toBe(1);
  });

  // CASE 7 — the single fact Sprint 5's ruling (f.v) turns on. Written as an
  // INEQUALITY so it survives even if case 3b's integers are wrong, while still
  // failing the moment resolveKt stops honouring `mode`.
  it("changes which section governs D3 when the floor participates", () => {
    expect(W.D3.table.governingSection).not.toBe(W.D3.floored.governingSection);
  });
});
