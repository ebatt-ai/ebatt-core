/**
 * EBATT-788 (OD-2): the worksheet's Kt column is K_t in hours, so that
 * ΔI × Kt (h) is the printed section term. Case 3 runs the real engine (the
 * EBATT-456 M1 lesson: a fixture that omits a field certifies a shape
 * production never renders); case 4 checks the identity on captured engine
 * output. The engine is read only here.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";

// The engine carries `import 'server-only'`. MUST precede the engine import
// (ieee485-characterization.test.ts:24-27).
vi.mock("server-only", () => ({}));

import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import { IEEE485_OUT_OF_SECTION_CELL } from "@/lib/calculations/shared/constants-public";
import {
  KT_HOURS_DECIMALS,
  formatKtHours,
  ktHours,
  readStoredPeriodTimes,
  worstCaseKtHours,
} from "@/lib/calculations/shared/kt-hours";
import type { DutyCyclePeriod, IEEE485Result, LoadStep } from "@/lib/calculations/shared/types";

const SYSTEM_VOLTAGE = 125;
const IDENTITY_TOLERANCE = 1e-9;
/** Amendment 3: ΔI × the printed Kt (h) stays within 0.01 Ah of the printed term. */
const PRINTED_TOLERANCE_AH = 0.01;
const MIN_CORPUS_PERIODS = 20;

/** `power` is in kW; `current` is display-only (the engine recomputes it). */
function dcLoad(id: number, power: number, startTime: number, endTime: number): LoadStep {
  return {
    id,
    type: "dc",
    power,
    current: (power * 1000) / SYSTEM_VOLTAGE,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `EBATT-788 step ${id}`,
  };
}

/** Spec fact 8: 10 A for 480 min, then 30 A for 1 min, VRLA, 25 °C, 15 % margin, 125 V. */
function fact8Result(): IEEE485Result {
  const loads = [dcLoad(1, 1.25, 0, 480), dcLoad(2, 3.75, 480, 481)];
  const result = calculateIEEE485BatterySize(loads, "vrla", 25, 1.15, SYSTEM_VOLTAGE);
  if (result === null) throw new Error("EBATT-788: the engine returned null for the fact-8 profile");
  return result;
}

type IdentityRow = Pick<DutyCyclePeriod, "loadChange" | "Kt" | "timeToEnd" | "cellSizeContribution">;

function identityGap(p: IdentityRow): number {
  const hours = ktHours(p.Kt, p.timeToEnd);
  if (hours === null) return Number.POSITIVE_INFINITY;
  return Math.abs(p.loadChange * hours - p.cellSizeContribution);
}

/** Amendment 3's printed rule, with the Kt (h) string supplied by the caller. */
function printedGap(p: IdentityRow, printedKt: string): number {
  return Math.abs(p.loadChange * Number(printedKt) - Number(p.cellSizeContribution.toFixed(2)));
}

describe("ktHours / formatKtHours", () => {
  it("should convert a capacity fraction to hours at five decimals", () => {
    expect(KT_HOURS_DECIMALS).toBe(5);
    expect(ktHours(1, 481)).toBe(481 / 60);
    expect(ktHours(0.1336, 1)).toBe(1 / 60 / 0.1336);
    expect(formatKtHours(1, 481)).toBe("8.01667");
    expect(formatKtHours(0.1336, 1)).toBe("0.12475");
  });

  it("should return null for a non-positive or non-finite argument and print the dash", () => {
    for (const fraction of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(ktHours(fraction, 30), `fraction ${fraction}`).toBeNull();
    }
    expect(ktHours(1, 0)).toBeNull();
    expect(formatKtHours(0, 0)).toBe(IEEE485_OUT_OF_SECTION_CELL);
  });
});

describe("the product rule on real engine output (fact-8 profile)", () => {
  it("should size 119 Ah with fractions 1 and 0.1336, and ΔI × Kt (h) equal to each term", () => {
    const r = fact8Result();
    // Spec §7's hand-derived pre-change figure. If this fails, the spec is
    // wrong: stop and report it, never edit the expectation.
    expect(r.requiredCellCapacity).toBe(119);
    expect(r.worstCasePeriod).toBe(2);
    expect(r.periods[0].Kt).toBe(1);
    expect(r.periods[1].Kt).toBe(0.1336);
    for (const p of r.periods) {
      expect(identityGap(p), `period ${p.periodNumber}`).toBeLessThan(IDENTITY_TOLERANCE);
    }
  });

  it("should hold the identity on every in-section period of the captured corpus", () => {
    const fixture = JSON.parse(
      readFileSync("src/__tests__/calculations/fixtures/ieee485-rating-basis-main.json", "utf8"),
    ) as { corpus: Array<{ id: string; result: Partial<IEEE485Result> }> };
    let checked = 0;
    for (const entry of fixture.corpus) {
      const { periods, worstCasePeriod } = entry.result;
      if (!Array.isArray(periods) || typeof worstCasePeriod !== "number") continue;
      for (const p of periods.filter((q) => q.periodNumber <= worstCasePeriod)) {
        const where = `${entry.id} P${p.periodNumber}`;
        expect(identityGap(p), where).toBeLessThan(IDENTITY_TOLERANCE);
        expect(printedGap(p, formatKtHours(p.Kt, p.timeToEnd)), where).toBeLessThanOrEqual(PRINTED_TOLERANCE_AH);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(MIN_CORPUS_PERIODS);
  });

  it("should reject large steps at four decimals and accept them at five (amendment 3 falsifier)", () => {
    const step = (amps: number): IdentityRow => ({ loadChange: amps, Kt: 0.1336, timeToEnd: 1, cellSizeContribution: (amps * (1 / 60)) / 0.1336 });
    // A local 4-dp print, NOT the helper: proves the rules below can fail.
    const fourDp = (row: IdentityRow): string => (ktHours(row.Kt, row.timeToEnd) ?? Number.NaN).toFixed(4);
    const termPrint = (row: IdentityRow): string => row.cellSizeContribution.toFixed(2);

    // Amendment 3's 250 A row: 250 × 0.1248 prints 31.20 against a term of
    // 31.19. That misses the strict rule, but its gap is the 0.01 bound itself
    // (0.00999… in floating point), so the ≤ 0.01 rule alone cannot reject it.
    const amps250 = step(250);
    expect(printedGap(amps250, formatKtHours(amps250.Kt, amps250.timeToEnd))).toBeLessThanOrEqual(PRINTED_TOLERANCE_AH);
    expect((amps250.loadChange * Number(fourDp(amps250))).toFixed(2)).not.toBe(termPrint(amps250));
    expect(printedGap(amps250, fourDp(amps250))).toBeCloseTo(PRINTED_TOLERANCE_AH, 10);

    // 400 A is the step whose 4-dp print fails the ≤ 0.01 rule outright (0.02).
    const amps400 = step(400);
    expect(printedGap(amps400, formatKtHours(amps400.Kt, amps400.timeToEnd))).toBeLessThanOrEqual(PRINTED_TOLERANCE_AH);
    expect(printedGap(amps400, fourDp(amps400))).toBeGreaterThan(PRINTED_TOLERANCE_AH);
  });
});

describe("worstCaseKtHours", () => {
  it("should give period 1's Kt (h) for the fact-8 result", () => {
    const w = worstCaseKtHours(fact8Result());
    expect(w).toMatchObject({ kind: "hours", period: 1 });
    expect(w.kind === "hours" ? w.hours.toFixed(5) : w.kind).toBe("8.01667");
  });

  it("should report no-section when worstCaseKtPeriod is 0", () => {
    expect(worstCaseKtHours({ worstCaseKt: 1.052, worstCaseKtPeriod: 0, periods: [] })).toEqual({ kind: "no-section" });
  });

  it("should report not-recorded, never the fraction, when an input is missing", () => {
    const periods = [{ periodNumber: 1, timeToEnd: 480 }];
    const sources = [
      { worstCaseKtPeriod: 1, periods },
      { worstCaseKt: 1.052, periods },
      { worstCaseKt: 1.052, worstCaseKtPeriod: 1 },
      { worstCaseKt: 1.052, worstCaseKtPeriod: 1, periods: [] },
      { worstCaseKt: 1.052, worstCaseKtPeriod: 1, periods: [{ periodNumber: 1, timeToEnd: 0 }] },
    ];
    for (const source of sources) {
      expect(worstCaseKtHours(source), JSON.stringify(source)).toEqual({ kind: "not-recorded" });
    }
  });
});

describe("readStoredPeriodTimes", () => {
  it("should return the engine's period times as {periodNumber, timeToEnd} pairs", () => {
    const r = fact8Result();
    expect(readStoredPeriodTimes(JSON.parse(JSON.stringify(r.periods)))).toEqual(
      r.periods.map((p) => ({ periodNumber: p.periodNumber, timeToEnd: p.timeToEnd })),
    );
  });

  it("should return undefined for a non-array or any malformed entry", () => {
    for (const value of ["garbage", null, [{ periodNumber: 1, timeToEnd: "5" }], [null]]) {
      expect(readStoredPeriodTimes(value), JSON.stringify(value)).toBeUndefined();
    }
  });
});
