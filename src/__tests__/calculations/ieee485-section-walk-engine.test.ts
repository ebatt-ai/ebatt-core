/**
 * EBATT-437 Sprint 1 — unit pins for the IEEE 485 §6.4.2 section walk, in
 * isolation. The module under test is INERT this sprint: nothing in `src/`
 * imports it and `engine-ieee485.ts` is unchanged (wiring is Sprint 3), so this
 * suite injects its own Kt resolver and never routes through the engine.
 *
 * Every expected figure is TRANSCRIBED from
 * `docs/architecture-status/EBATT-415-section-walk.md` with its line cited
 * beside it. None is derived here and none is read back out of `walkSections`.
 *
 * Distinct from `src/__tests__/scripts/ieee485-section-walk.test.ts`, which
 * falsifies the audit script rather than this module.
 */
import { describe, it, expect, vi } from "vitest";

// The module under test carries `import 'server-only'`, which throws outside a
// react-server condition. MUST precede the module imports.
// Precedent: ieee485-sub-hour-floor.test.ts:22.
vi.mock("server-only", () => ({}));

import { walkSections } from "@/lib/calculations/server/ieee485-section-walk";
import { getKtFactor } from "@/lib/calculations/server/engine-ieee485";
// Fixtures and Kt resolvers live in a sibling module: Sprint 2's fallback F3,
// taken because the combined file crossed the 300-line cap.
import {
  resolveVrlaKt,
  resolveVrlaKtTableOnly,
  C1,
  C2,
  L1,
  D1,
  D2,
  D3,
} from "./ieee485-section-walk-fixtures";

describe("EBATT-437 §6.4.2 section walk", () => {
  it("C1: one section, F = 400.000000 Ah, S* = 1", () => {
    const walk = walkSections(C1, resolveVrlaKt);
    expect(walk.candidates).toHaveLength(1);
    expect(walk.candidates[0].uncorrectedAh).toBeCloseTo(400.0, 6); // record :100
    expect(walk.uncorrectedAh).toBeCloseTo(400.0, 6); // record :101
    expect(walk.governingSection).toBe(1); // record :101
  });

  it("C2: three candidates 20.496003 / 111.151287 / 696.391007, S* = 3", () => {
    // EBATT-448 (P27): every value below moves. The envelope band widens to
    // [5,480], so every term keyed under 480 min in this fixture now takes the
    // envelope instead of the shipped table (was 12.165450 / 70.688232 /
    // 663.177675). This does not move `requiredCellCapacity` off S* = 3, and
    // `ieee485-duty-cycle-shapes.test.ts` pins the corrected 1002 Ah row.
    const walk = walkSections(C2, resolveVrlaKt);
    expect(walk.candidates.map((c) => c.uncorrectedAh)).toHaveLength(3);
    expect(walk.candidates[0].uncorrectedAh).toBeCloseTo(20.496003, 6);
    expect(walk.candidates[1].uncorrectedAh).toBeCloseTo(111.151287, 6);
    expect(walk.candidates[2].uncorrectedAh).toBeCloseTo(696.391007, 6);
    expect(walk.uncorrectedAh).toBeCloseTo(696.391007, 6);
    expect(walk.governingSection).toBe(3);

    // The governing section's per-term detail.
    const terms = walk.candidates[2].terms;
    expect(terms.map((t) => t.tMinutes)).toEqual([480, 420, 360]);
    expect(terms[0].Kt).toBeCloseTo(1.0, 7);
    expect(terms[1].Kt).toBeCloseTo(0.9633311, 7); // was 0.9965907 (table)
    expect(terms[2].Kt).toBeCloseTo(0.921, 7); // was 0.992655 (table)
  });

  it("L1: F = 1200.000000 Ah, S* = 1, t = 1440 (high clamp untouched)", () => {
    const walk = walkSections(L1, resolveVrlaKt);
    expect(walk.uncorrectedAh).toBeCloseTo(1200.0, 6); // record :109
    expect(walk.governingSection).toBe(1); // record :109
    expect(walk.candidates[0].terms[0].tMinutes).toBe(1440); // record :109
  });

  it("structural: N sections, section S has S terms, t = end(S) − start(P)", () => {
    const walk = walkSections(C2, resolveVrlaKt);
    expect(walk.candidates).toHaveLength(C2.length);
    walk.candidates.forEach((candidate, i) => {
      expect(candidate.section).toBe(i + 1);
      expect(candidate.terms).toHaveLength(i + 1);
      candidate.terms.forEach((term, p) => {
        expect(term.tMinutes).toBe(C2[i].endTime - C2[p].startTime);
        expect(term.deltaAmps).toBe(C2[p].loadChange);
        // EBATT-448 (P27): no longer mode-invariant. The envelope band widens
        // to [5,480], so every term keyed under 480 min now floors — only a
        // term keyed at EXACTLY 480 min does not (SPEC §3.4, the anchor
        // equality that keeps the 480-min pin from moving).
        expect(term.ktFloorApplied).toBe(term.tMinutes !== 480);
      });
    });
  });

  it("empty duty cycle: no candidates, no governing section, F = 0", () => {
    expect(walkSections([], resolveVrlaKt)).toEqual({
      candidates: [],
      governingSection: 0,
      uncorrectedAh: 0,
    });
  });

  it("the injected resolver tracks the engine's own Kt accessor", () => {
    for (const t of [30, 60, 120, 360, 420, 480, 1440]) {
      expect(resolveVrlaKt(t).kt).toBe(getKtFactor("vrla", t));
    }
  });

  // ---------------------------------------------------------------------------
  // EBATT-437 Sprint 2 — the three DECREASING rows and the structural
  // properties. Every literal below is transcribed from the "floored" column of
  // `EBATT-415-section-walk.md`, which ADR-015 ruling (f.v) rules binding. The
  // "table" column (5.807201 / 140.646976 / 249) is NOT binding and appears
  // exactly once below, as an explicitly labelled counterfactual.
  // ---------------------------------------------------------------------------

  it("D1: S=1 takes the sub-hour floor, S=2 governs at 400.604600 Ah", () => {
    // EBATT-448 (P27): S=2's t=479 term now takes the envelope (0.9994273),
    // not the shipped table (0.999947) — was 400.812078. S=1 is unmoved (t=1
    // already took the envelope pre-EBATT-448).
    const walk = walkSections(D1, resolveVrlaKt);
    expect(walk.candidates).toHaveLength(2);
    expect(walk.candidates[0].uncorrectedAh).toBeCloseTo(12.47505, 6);
    expect(walk.candidates[0].terms[0].tMinutes).toBe(1);
    expect(walk.candidates[0].terms[0].Kt).toBeCloseTo(0.1336, 7);
    expect(walk.candidates[0].terms[0].ktFloorApplied).toBe(true);
    expect(walk.candidates[1].uncorrectedAh).toBeCloseTo(400.6046, 6);
    expect(walk.candidates[1].terms[0].termAh).toBeCloseTo(800.0, 6);
    expect(walk.candidates[1].terms[1].termAh).toBeCloseTo(-399.3954, 6); // was -399.187922
    expect(walk.governingSection).toBe(2);
    expect(walk.uncorrectedAh).toBeCloseTo(400.6046, 6);
  });

  it("D2: S=2 FLIPS POSITIVE under the widened band; S=3 governs at 53.423339 Ah", () => {
    // EBATT-448 (P27) — SPEC §3.6 FINDING, see ieee485-duty-cycle-shapes.test.ts
    // for the customer-facing consequence (84 -> 77 Ah). Two structural changes
    // versus pre-EBATT-448:
    //
    // S=2's SIGN FLIPS from negative to positive. Pre-flip, S=2's t=60 term
    // took the shipped table (0.822, unfloored — the old boundary was strictly
    // `< 60`) while its t=55 term already took the envelope (0.4879, floored):
    // +72.992701 (P1) − 75.152012 (P2) = −2.159311. Post-flip, t=60 ALSO takes
    // the envelope (0.4879, the same value as t=55, by construction — the
    // monotone-repaired curve is flat at 0.4879 across [45,60]): +122.976020
    // (P1) − 75.152012 (P2) = +47.824008. The section is no longer the
    // "negative and legitimate" demonstration it used to be — S=3's terms
    // below still carry that weight (two negative contributions).
    //
    // S=3 moves for the same reason as the duty-cycle-shapes D2 row: P2 (t=475)
    // and P3 (t=420) now take the envelope instead of the shipped table.
    const walk = walkSections(D2, resolveVrlaKt);
    expect(walk.candidates).toHaveLength(3);
    expect(walk.candidates[0].uncorrectedAh).toBeCloseTo(37.42515, 6); // unmoved
    expect(walk.candidates[1].uncorrectedAh).toBeCloseTo(47.824008, 6); // was -2.159311
    expect(walk.candidates[2].uncorrectedAh).toBeCloseTo(53.423339, 6); // was 57.88945

    const terms = walk.candidates[2].terms;
    expect(terms.map((t) => t.tMinutes)).toEqual([480, 475, 420]);
    expect(terms[0].termAh).toBeCloseTo(480.0, 6);
    expect(terms[1].termAh).toBeCloseTo(-317.579871, 6); // was -316.75135
    expect(terms[2].termAh).toBeCloseTo(-108.99679, 6); // was -105.3592
    expect(terms[0].Kt).toBeCloseTo(1.0, 7);
    expect(terms[1].Kt).toBeCloseTo(0.9971245, 7); // was 0.9997326 (table)
    expect(terms[2].Kt).toBeCloseTo(0.9633311, 7); // was 0.9965907 (table)
    expect(walk.governingSection).toBe(3);
  });

  it("D3: the FIRST section governs, not the last — 338.409475 Ah at S=1", () => {
    // S=1 is unmoved: t=30 is well under 60 min and already took the envelope
    // pre-EBATT-448. S=2 (non-governing) moves: its t=450 term now takes the
    // envelope (0.9822772) instead of the shipped table (~0.988), because 450
    // sits inside the widened [60,480] band.
    const walk = walkSections(D3, resolveVrlaKt);
    expect(walk.candidates).toHaveLength(2);
    expect(walk.candidates[0].uncorrectedAh).toBeCloseTo(338.409475, 6);
    expect(walk.candidates[0].terms[0].tMinutes).toBe(30);
    expect(walk.candidates[0].terms[0].Kt).toBeCloseTo(0.2955, 7);
    expect(walk.candidates[0].terms[0].ktFloorApplied).toBe(true);
    expect(walk.candidates[1].uncorrectedAh).toBeCloseTo(149.289287, 6); // was 172.648039
    expect(walk.candidates[1].terms.map((t) => t.tMinutes)).toEqual([480, 450]);
    expect(walk.candidates[1].terms[0].termAh).toBeCloseTo(1600.0, 6);
    expect(walk.candidates[1].terms[1].termAh).toBeCloseTo(-1450.710713, 6); // was -1427.351961
    expect(walk.governingSection).toBe(1);
    expect(walk.uncorrectedAh).toBeCloseTo(338.409475, 6);
  });

  it("property (f.ii): negative ΔA are carried into the sum, never zeroed", () => {
    expect(
      walkSections(D1, resolveVrlaKt).candidates[1].terms[1].termAh,
    ).toBeCloseTo(-399.3954, 6); // EBATT-448: was -399.187922
    const d2Terms = walkSections(D2, resolveVrlaKt).candidates[2].terms;
    expect(d2Terms[1].termAh).toBeCloseTo(-317.579871, 6); // was -316.75135
    expect(d2Terms[2].termAh).toBeCloseTo(-108.99679, 6); // was -105.3592

    // The shipped engine's defect signature is a ZEROED term (record :29-32);
    // pin its absence directly across every section of every D row.
    for (const periods of [D1, D2, D3]) {
      for (const candidate of walkSections(periods, resolveVrlaKt).candidates) {
        for (const term of candidate.terms) {
          if (term.deltaAmps !== 0) expect(term.termAh).not.toBe(0);
        }
      }
    }
  });

  it("property (f.iii): F is the argmax over sections, not a running total", () => {
    const walk = walkSections(D3, resolveVrlaKt);
    // Both at once. A prefix-sum or running-maximum walk reports the LAST
    // section (or the running total) and so cannot yield S* = 1 while S=2 is
    // strictly smaller. Record :90.
    expect(walk.candidates[1].uncorrectedAh).toBeLessThan(
      walk.candidates[0].uncorrectedAh,
    );
    expect(walk.governingSection).toBe(1); // record :90
  });

  it("property (f.i): t is keyed per (P, S), not to the end of the cycle", () => {
    const walk = walkSections(D3, resolveVrlaKt);
    // The SAME period 1, two different t. An engine measuring timeToEnd to the
    // end of the whole cycle yields 480 in both. Record :86 vs :88.
    expect(walk.candidates[0].terms[0].tMinutes).toBe(30); // record :86
    expect(walk.candidates[1].terms[0].tMinutes).toBe(480); // record :88

    for (const periods of [D1, D2, D3]) {
      walkSections(periods, resolveVrlaKt).candidates.forEach((candidate, i) => {
        expect(candidate.terms).toHaveLength(i + 1);
        candidate.terms.forEach((term, p) => {
          expect(term.tMinutes).toBe(periods[i].endTime - periods[p].startTime);
          expect(term.deltaAmps).toBe(periods[p].loadChange);
        });
      });
    }
  });

  it("property (f.v): the sub-hour floor is keyed by the SECTION-scoped t", () => {
    // BINDING — ADR-015 (f.v) rules the floored column. Record :84-86, :90.
    const floored = walkSections(D3, resolveVrlaKt);
    expect(floored.candidates[0].uncorrectedAh).toBeCloseTo(338.409475, 6); // record :85
    expect(floored.candidates[0].terms[0].Kt).toBeCloseTo(0.2955, 7); // record :86
    expect(floored.candidates[0].terms[0].ktFloorApplied).toBe(true); // record :86
    expect(floored.governingSection).toBe(1); // record :90

    // COUNTERFACTUAL ONLY — what the walk would return if the floor never
    // engaged, i.e. the record's "table" column. NOT a supported mode, and no
    // capacity figure (249) is asserted anywhere: correction is Sprint 3's.
    const tableOnly = walkSections(D3, resolveVrlaKtTableOnly);
    expect(tableOnly.candidates[0].uncorrectedAh).toBeCloseTo(140.646976, 6); // record :85
    expect(tableOnly.candidates[0].terms[0].Kt).toBeCloseTo(0.711, 7); // record :86
    expect(tableOnly.candidates[0].terms[0].ktFloorApplied).toBe(false); // record :86
    expect(tableOnly.governingSection).toBe(2); // record :90

    // EBATT-448 (P27): S=2 is NO LONGER mode-invariant. Pre-EBATT-448, t=450
    // was above the old 60-min boundary and untouched by the floor in EITHER
    // mode, so `floored` and `tableOnly` agreed at S=2 (172.648039) and the
    // S* flip was attributable to the floor at t=30 alone. The widened
    // [5,480] band now reaches t=450 too: `floored` (the envelope-recomposed
    // resolver) drops S=2 to 149.289287 while `tableOnly` (the counterfactual,
    // untouched by this item) stays at 172.648039. The S* flip (governingSection
    // 1 vs 2) still holds either way — S=1 falls further still (140.646976 in
    // table-only mode) — but the two no longer numerically agree at S=2.
    expect(floored.candidates[1].uncorrectedAh).toBeCloseTo(149.289287, 6);
    expect(tableOnly.candidates[1].uncorrectedAh).toBeCloseTo(172.648039, 6);
  });
});
