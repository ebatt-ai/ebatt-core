import { describe, it, expect, vi } from "vitest";

// `server/temperature-correction.ts` carries `import "server-only"` and imports
// the table module, which carries it too. `server-only` throws outside a
// react-server condition, so this MUST precede the import below.
// Precedent: src/__tests__/calculations/ieee485-temperature-table.test.ts:1-6.
vi.mock("server-only", () => ({}));

import {
  evaluateTemperatureCorrection,
  BELOW_TABLE_WARNING_PREFIX,
} from "@/lib/calculations/server/temperature-correction";

/**
 * EBATT-461 Sprint 2 — behaviour pins for the §6.3.2 temperature evaluator.
 *
 * Every expected factor below is typed by hand from spec §5.0 D2 and §5 Sprint
 * 2. **No expectation is read back from the module under test or from the table
 * module** — importing the table and asserting against it would assert the
 * evaluator against itself.
 *
 * Non-vacuity: case 1 is a positive pin, so the "does not contain" and "is not
 * equal to" assertions in cases 8 and 9 cannot pass on a thrown or NaN path.
 */
describe("EBATT-461 evaluateTemperatureCorrection", () => {
  // Case 1. Non-vacuity, deliberately first in the file.
  it("returns a finite factor greater than 1 below the reference", () => {
    const verdict = evaluateTemperatureCorrection(10);
    expect(Number.isFinite(verdict.factor)).toBe(true);
    expect(verdict.factor).toBeGreaterThan(1);
  });

  // Case 2. The eight operative rows that survive 2-dp rounding unchanged.
  // 25.0 is served by the at-or-above-reference guard, never by a table read.
  it.each([
    [4.4, 1.3],
    [7.2, 1.25],
    [10.0, 1.19],
    [12.8, 1.15],
    [15.6, 1.11],
    [18.3, 1.08],
    [21.1, 1.04],
  ])("returns the printed factor at %p °C (tabulated)", (celsius, expected) => {
    const verdict = evaluateTemperatureCorrection(celsius);
    expect(verdict.factor).toBe(expected);
    expect(verdict.basis).toBe("tabulated");
    expect(verdict.outsideStandard).toBe(false);
  });

  it("returns exactly 1.0 at the 25.0 °C reference row", () => {
    const verdict = evaluateTemperatureCorrection(25.0);
    expect(verdict.factor).toBe(1.0);
    expect(verdict.basis).toBe("at-or-above-reference");
    expect(verdict.outsideStandard).toBe(false);
  });

  // Case 3. Spec §5.0 D2's deviation table, pinned verbatim. A reviewer can
  // diff the spec table against this block row for row.
  //
  // THE FIVE DOWNWARD ROWS ARE INTENDED. Do not "fix" them by special-casing
  // tabulated rows to return their printed value: D2 rejects exactly that
  // reading, because it creates a downward spike of 0.004 at 20.0 °C — the
  // round number a user is most likely to type.
  it.each([
    [18.9, 1.07], // printed 1.072, Δ −0.002
    [19.4, 1.06], // printed 1.064, Δ −0.004
    [20.0, 1.06], // printed 1.056, Δ +0.004
    [20.6, 1.05], // printed 1.048, Δ +0.002
    [21.7, 1.03], // printed 1.034, Δ −0.004
    [22.2, 1.03], // printed 1.029, Δ +0.001
    [22.8, 1.02], // printed 1.023, Δ −0.003
    [23.4, 1.02], // printed 1.017, Δ +0.003
    [23.9, 1.01], // printed 1.011, Δ −0.001
    [24.5, 1.01], // printed 1.006, Δ +0.004
  ])("rounds the %p °C row to its D2 value", (celsius, expected) => {
    const verdict = evaluateTemperatureCorrection(celsius);
    expect(verdict.factor).toBe(expected);
    expect(verdict.basis).toBe("tabulated");
    expect(verdict.outsideStandard).toBe(false);
  });

  // Case 4. The assertion that catches the anchor-dip D2 rejects. Steps are
  // built as i / 10 over integers, never by accumulating += 0.1.
  it("never increases the factor as temperature rises from 4.0 to 25.0 °C", () => {
    let previous = Number.POSITIVE_INFINITY;
    for (let i = 40; i <= 250; i++) {
      const celsius = i / 10;
      const { factor } = evaluateTemperatureCorrection(celsius);
      expect(factor, `factor rose at ${celsius} °C`).toBeLessThanOrEqual(
        previous,
      );
      previous = factor;
    }
  });

  // Case 5. 11.4 sits between 10.0 (1.19) and 12.8 (1.15):
  // raw = 1.19 − 0.04 × (1.4 / 2.8) = 1.17, exact at 2 dp.
  it("interpolates linearly between adjacent rows", () => {
    const verdict = evaluateTemperatureCorrection(11.4);
    expect(verdict.factor).toBe(1.17);
    expect(verdict.basis).toBe("interpolated");
    expect(verdict.outsideStandard).toBe(false);
  });

  // Case 6. −40 is the schema minimum (shared/schemas.ts:37) and therefore
  // production-reachable, not a hypothetical.
  it.each([[4.3], [0], [-40]])(
    "clamps %p °C to the coldest row and flags it outside the standard",
    (celsius) => {
      const verdict = evaluateTemperatureCorrection(celsius);
      expect(verdict.factor).toBe(1.3);
      expect(verdict.basis).toBe("clamped-below-table");
      expect(verdict.outsideStandard).toBe(true);
    },
  );

  // Case 7. The 4.4 °C boundary is inclusive.
  it("treats the 4.4 °C boundary as inclusive", () => {
    const onBoundary = evaluateTemperatureCorrection(4.4);
    expect(onBoundary.factor).toBe(1.3);
    expect(onBoundary.basis).toBe("tabulated");
    expect(onBoundary.outsideStandard).toBe(false);

    const justBelow = evaluateTemperatureCorrection(4.399);
    expect(justBelow.factor).toBe(1.3);
    expect(justBelow.basis).toBe("clamped-below-table");
    expect(justBelow.outsideStandard).toBe(true);
  });

  // Case 8. The warm side is flat 1.0 (ADR-017 (h.2)).
  it.each([[25], [30], [40], [48.9], [60]])(
    "returns exactly 1.0 at %p °C without consulting the table",
    (celsius) => {
      const verdict = evaluateTemperatureCorrection(celsius);
      expect(verdict.factor).toBe(1.0);
      expect(verdict.basis).toBe("at-or-above-reference");
      expect(verdict.outsideStandard).toBe(false);
    },
  );

  // Explicit negatives: these sub-1.0 rows exist in the table and must never be
  // reached. Adding an upper clamp would be the "fix" ADR-017 (h.2) forbids.
  it("never reads the sub-1.0 rows that exist above the reference", () => {
    expect(evaluateTemperatureCorrection(30).factor).not.toBe(0.956);
    expect(evaluateTemperatureCorrection(48.9).factor).not.toBe(0.86);
  });

  // Case 9. Sprint 5's §8.A RA-4 asserts the assembled warning contains none of
  // these three; the prefix is a substring of it, so pin them here at the cause.
  it("names the 4.4 °C limit without claiming the standard", () => {
    expect(BELOW_TABLE_WARNING_PREFIX).toContain("4.4");
    expect(BELOW_TABLE_WARNING_PREFIX).not.toContain("Peukert");
    expect(BELOW_TABLE_WARNING_PREFIX).not.toContain("§6.3.2");
    expect(BELOW_TABLE_WARNING_PREFIX).not.toContain("per IEEE 485");
  });

  // Case 10. Sprint 3 gates BOTH the new warning AND the suppression of the
  // existing "per §6.3.2" compliance note on this single flag. If it ever
  // drifts from the basis, Sprint 3 attributes a clamped 1.300 to a clause that
  // does not contain it.
  it.each([[-40], [4.399], [4.4], [11.4], [21.1], [25], [60]])(
    "sets outsideStandard iff the basis is clamped-below-table, at %p °C",
    (celsius) => {
      const verdict = evaluateTemperatureCorrection(celsius);
      expect(verdict.outsideStandard).toBe(
        verdict.basis === "clamped-below-table",
      );
    },
  );
});
