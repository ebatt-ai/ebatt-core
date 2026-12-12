/**
 * EBATT-BUGFIX-3049 — OD-52 a: below 20 °C a result whose continuous rating is
 * the default is stamped "current rating not derated for temperature", alongside
 * the existing cold-capacity stamp when both apply. The sized number never moves.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import cases from "./fixtures/lfp-sizing-cases.json";
import {
  COLD_PROVISIONAL_THRESHOLD_C,
  PROVISIONAL_NO_COLD,
  PROVISIONAL_NO_CURRENT_DERATE,
  sizeLithiumStandby,
} from "@/lib/calculations/server/lithium/capacity-sizing";
import { PROVISIONAL_DEFAULT_CURRENT } from "@/lib/calculations/server/lithium/result-assembly";
import type {
  LithiumSizingFactors,
  LithiumSizingInput,
  LithiumSizingResult,
} from "@/lib/calculations/shared/lithium-sizing-types";

const DEFAULTS = cases.defaultFactors as unknown as LithiumSizingFactors;
const JOINED =
  "no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed";
const CURRENT_ONLY =
  "current rating not derated for temperature; continuous current rating not entered; 1 C assumed";
const ROW2: LithiumSizingInput["steps"] = [
  { startTime: 0, endTime: 480, amperes: 20 },
  { startTime: 480, endTime: 481, amperes: 120 },
];

function size(overrides: Partial<LithiumSizingInput> = {}): LithiumSizingResult {
  return sizeLithiumStandby({
    steps: ROW2,
    cellsInSeries: 36,
    systemVoltage: 115.2,
    temperatureC: 5,
    factors: { ...DEFAULTS },
    ...overrides,
  });
}

/** The sized fields the stamp must never move. */
function sizedFields(result: LithiumSizingResult): Record<string, unknown> {
  return {
    ratedAh: result.ratedAh,
    ratedAhOneDecimal: result.ratedAhOneDecimal,
    headlineAh: result.headlineAh,
    governedBy: result.governedBy,
    ampereHours: result.ampereHours,
    current: result.current,
    lowCharge: result.lowCharge,
    racks: result.racks,
    steps: result.steps,
    warnings: result.warnings,
    working: result.working,
    totalAhRemoved: result.totalAhRemoved,
  };
}

describe("OD-52 a constants", () => {
  it("should export the exact threshold and disclosure strings", () => {
    expect(COLD_PROVISIONAL_THRESHOLD_C).toBe(20);
    expect(PROVISIONAL_NO_COLD).toBe("no cold derate applied");
    expect(PROVISIONAL_NO_CURRENT_DERATE).toBe("current rating not derated for temperature");
  });
});

describe("the current-derate provisional stamp", () => {
  it("should join both stamps when no cold figure and a default rating apply at 5 C", () => {
    const result = size();
    expect(result.provisional).toBe(JOINED);
    expect(result.ratedAhOneDecimal).toBe(234.5);
    expect(result.headlineAh).toBe(235);
    expect(result.governedBy).toBe("ampere-hours");
    expect(result.racks.racksRequired).toBe(3);
    expect(result.racks.racksInstalled).toBe(4);
  });

  it("should stamp the current derate alone when a cold figure is entered at 5 C", () => {
    const result = size({
      factors: { ...DEFAULTS, coldCapacityFraction: { value: 0.7, source: "entered" } },
    });
    expect(result.provisional).toBe(CURRENT_ONLY);
    expect(result.ratedAhOneDecimal).toBe(335);
    expect(result.headlineAh).toBe(335);
    expect(result.racks.racksRequired).toBe(4);
    expect(result.racks.racksInstalled).toBe(5);
  });

  it("should keep only the cold stamp when the rating is entered at 5 C", () => {
    const result = size({
      factors: { ...DEFAULTS, continuousC: { value: 1, source: "entered" } },
    });
    expect(result.provisional).toBe(PROVISIONAL_NO_COLD);
    expect(result.ratedAhOneDecimal).toBe(234.5);
    expect(result.headlineAh).toBe(235);
    expect(result.governedBy).toBe("ampere-hours");
  });

  it("should stamp the temperature derate iff strictly below 20 C with an entered rating", () => {
    const enteredRating = {
      ...DEFAULTS,
      continuousC: { value: 1, source: "entered" as const },
    };
    expect(size({ temperatureC: 19, factors: enteredRating }).provisional).toBe(PROVISIONAL_NO_COLD);
    expect(size({ temperatureC: 20, factors: enteredRating }).provisional).toBeNull();
    expect(size({ temperatureC: 25, factors: enteredRating }).provisional).toBeNull();
    const entered = size({
      temperatureC: 20,
      factors: { ...enteredRating, coldCapacityFraction: { value: 0.7, source: "entered" } },
    });
    expect(entered.provisional).toBeNull();
  });

  it("should carry the default-rating stamp at every temperature", () => {
    expect(size({ temperatureC: 19 }).provisional).toBe(JOINED);
    expect(size({ temperatureC: 20 }).provisional).toBe(PROVISIONAL_DEFAULT_CURRENT);
    expect(size({ temperatureC: 25 }).provisional).toBe(PROVISIONAL_DEFAULT_CURRENT);
  });

  it("should stamp the review's 0 C row 6 while sizing the same 330 Ah", () => {
    const result = size({
      steps: [
        { startTime: 0, endTime: 60, amperes: 10 },
        { startTime: 60, endTime: 61, amperes: 300 },
      ],
      temperatureC: 0,
    });
    expect(result.provisional).toBe(JOINED);
    expect(result.ratedAhOneDecimal).toBe(330);
    expect(result.headlineAh).toBe(330);
    expect(result.governedBy).toBe("current");
    expect(result.racks.racksRequired).toBe(4);
    expect(result.racks.racksInstalled).toBe(5);
  });
});

describe("the stamp moves no sized field for any shared case", () => {
  it("should size identically with the rating default or entered", () => {
    for (const c of cases.cases) {
      const base: LithiumSizingInput = {
        steps: c.loads,
        cellsInSeries: c.cells,
        systemVoltage: c.systemVoltage,
        temperatureC: c.temperatureC,
        factors: { ...DEFAULTS, ...(c.factors as unknown as Partial<LithiumSizingFactors>) },
      };
      const entered: LithiumSizingInput = {
        ...base,
        factors: {
          ...base.factors,
          continuousC: { value: base.factors.continuousC.value, source: "entered" },
        },
      };
      expect(sizedFields(sizeLithiumStandby(base)), c.id).toEqual(
        sizedFields(sizeLithiumStandby(entered)),
      );
    }
  });
});
