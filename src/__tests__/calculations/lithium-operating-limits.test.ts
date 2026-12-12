/**
 * EBATT-938 Sprint 4: starting state of charge and the entered discharge
 * ceiling (spec §3.3, §4.4, §5 Sprint 4). The effective usable fraction is
 * `usableFraction − (1 − startingCharge)` and it must reach the ampere-hour
 * check, the working line and both traces.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  resolveMaxDischargeTemperature,
  resolveStartingCharge,
} from "@/lib/calculations/server/lithium/operating-limits";
import { sizeLithiumStandby } from "@/lib/calculations/server/lithium/capacity-sizing";
import {
  LithiumSizingInputError,
  type LithiumSizingFactors,
  type LithiumSizingInput,
} from "@/lib/calculations/shared/lithium-sizing-types";

/** ADR-077 defaults from SPEC §4.4. */
const DEFAULT_FACTORS: LithiumSizingFactors = {
  designMargin: { value: 0.1, source: "default" },
  usableFraction: { value: 0.95, source: "default" },
  coldCapacityFraction: { value: null, source: "default" },
  endOfLifeFraction: { value: 0.8, source: "default" },
  continuousC: { value: 1, source: "default" },
  shortTimeTiers: { value: [], source: "default" },
  recoverySeconds: { value: null, source: "default" },
  lowChargeContinuousC: { value: null, source: "default" },
  rackAh: { value: 100, source: "default" },
};

function makeInput(overrides: Partial<LithiumSizingInput> = {}): LithiumSizingInput {
  return {
    steps: [{ startTime: 0, endTime: 60, amperes: 10 }],
    cellsInSeries: 15,
    systemVoltage: 48,
    temperatureC: 25,
    factors: { ...DEFAULT_FACTORS },
    ...overrides,
  };
}

/** PRD row 3: 30 A for 240 min removes 120 Ah. */
const ROW_3_STEPS = [{ startTime: 0, endTime: 240, amperes: 30 }];

describe("resolveStartingCharge", () => {
  it("should default to 100 % with the default source", () => {
    expect(resolveStartingCharge(makeInput())).toEqual({ value: 1, source: "default" });
  });

  it("should accept an entered 0.9 and mark it entered", () => {
    expect(resolveStartingCharge(makeInput({ startingCharge: 0.9 }))).toEqual({
      value: 0.9,
      source: "entered",
    });
  });

  it("should refuse a start outside (0, 1]", () => {
    for (const value of [0, -0.1, 1.1, Number.NaN]) {
      expect(() => resolveStartingCharge(makeInput({ startingCharge: value }))).toThrow(
        LithiumSizingInputError,
      );
      expect(() => resolveStartingCharge(makeInput({ startingCharge: value }))).toThrow(
        /startingCharge must be in \(0, 1\]/,
      );
    }
  });

  it("should refuse a start at or below 1 - usableFraction and accept just above it", () => {
    expect(() => resolveStartingCharge(makeInput({ startingCharge: 0.05 }))).toThrow(
      /no capacity remains/,
    );
    expect(() => resolveStartingCharge(makeInput({ startingCharge: 0.06 }))).not.toThrow();
    expect(() =>
      resolveStartingCharge(
        makeInput({
          startingCharge: 0.09,
          factors: { ...DEFAULT_FACTORS, usableFraction: { value: 0.9, source: "entered" } },
        }),
      ),
    ).toThrow(/no capacity remains/);
    // Float boundaries: `s <= 1 - u` would wrongly accept these, but the engine's
    // `u - (1 - s) <= 0` leaves no usable capacity; schema and engine must agree.
    for (const [startingCharge, usableFraction] of [
      [0.1, 0.9],
      [0.2, 0.8],
    ] as const) {
      expect(() =>
        resolveStartingCharge(
          makeInput({
            startingCharge,
            factors: { ...DEFAULT_FACTORS, usableFraction: { value: usableFraction, source: "entered" } },
          }),
        ),
      ).toThrow(/no capacity remains/);
      expect(() =>
        sizeLithiumStandby(
          makeInput({
            steps: ROW_3_STEPS,
            startingCharge,
            factors: { ...DEFAULT_FACTORS, usableFraction: { value: usableFraction, source: "entered" } },
          }),
        ),
      ).toThrow(LithiumSizingInputError);
    }
  });
});

describe("resolveMaxDischargeTemperature", () => {
  it("should default to the 55 °C ceiling when none is sent", () => {
    expect(resolveMaxDischargeTemperature(makeInput())).toEqual({ value: 55, source: "default" });
  });

  it("should disclose an entered ceiling at or above the design temperature", () => {
    expect(
      resolveMaxDischargeTemperature(makeInput({ maxDischargeTemperature: 60 })),
    ).toEqual({ value: 60, source: "entered" });
    expect(
      resolveMaxDischargeTemperature(makeInput({ temperatureC: 25, maxDischargeTemperature: 25 })),
    ).toEqual({ value: 25, source: "entered" });
  });

  it("should refuse a ceiling below the design temperature and name both", () => {
    expect(() =>
      resolveMaxDischargeTemperature(makeInput({ temperatureC: 25, maxDischargeTemperature: 20 })),
    ).toThrow(/25 °C is above the maximum discharge temperature 20 °C/);
  });

  it("should refuse 56 °C against the 55 °C default and accept 54 °C", () => {
    expect(() => resolveMaxDischargeTemperature(makeInput({ temperatureC: 56 }))).toThrow(
      /56 °C is above the maximum discharge temperature 55 °C/,
    );
    expect(resolveMaxDischargeTemperature(makeInput({ temperatureC: 54 }))).toEqual({
      value: 55,
      source: "default",
    });
  });

  it("should accept 56 °C when a 60 °C ceiling is entered", () => {
    expect(
      resolveMaxDischargeTemperature(makeInput({ temperatureC: 56, maxDischargeTemperature: 60 })),
    ).toEqual({ value: 60, source: "entered" });
  });
});

describe("starting charge in the composition", () => {
  it("should size PRD row 3 at 194.1 Ah / 195 on a 0.9 start", () => {
    const result = sizeLithiumStandby(
      makeInput({ steps: ROW_3_STEPS, startingCharge: 0.9 }),
    );
    expect(result.ampereHours.usableFraction).toBeCloseTo(0.85, 10);
    expect(result.ampereHours.ratedAh).toBeCloseTo(194.117647, 5);
    expect(result.ratedAhOneDecimal).toBe(194.1);
    expect(result.headlineAh).toBe(195);
    expect(result.factors.startingCharge).toEqual({ value: 0.9, source: "entered" });
    expect(result.factors.usableFraction).toEqual({ value: 0.95, source: "default" });
    expect(result.working.ampereHours).toContain("0.85");
    expect(result.working.ampereHours).not.toContain("0.95");
    expect(result.steps[0].stateOfCharge).toBeCloseTo(
      0.9 - 120 / (194.117647 * 0.8),
      5,
    );
  });

  it("should keep PRD row 3 at 173.7 Ah / 174 with no starting charge", () => {
    const result = sizeLithiumStandby(makeInput({ steps: ROW_3_STEPS }));
    expect(result.ampereHours.usableFraction).toBeCloseTo(0.95, 10);
    expect(result.ampereHours.ratedAh).toBeCloseTo(173.684211, 5);
    expect(result.headlineAh).toBe(174);
    expect(result.factors.startingCharge).toEqual({ value: 1, source: "default" });
    expect(result.working.ampereHours).toContain("0.95");
    expect(result.steps[0].stateOfCharge).toBeCloseTo(1 - 120 / (173.684211 * 0.8), 5);
  });

  it("should start the step trace at the entered starting charge", () => {
    const result = sizeLithiumStandby(
      makeInput({
        steps: [
          { startTime: 0, endTime: 1, amperes: 0 },
          { startTime: 1, endTime: 241, amperes: 30 },
        ],
        startingCharge: 0.9,
      }),
    );
    expect(result.steps[0].stateOfCharge).toBe(0.9);
    expect(result.steps[1].stateOfCharge).toBeCloseTo(0.9 - 120 / (194.117647 * 0.8), 5);
  });

  it("should write the entered ceiling or the 55 °C default on every result", () => {
    expect(
      sizeLithiumStandby(makeInput({ maxDischargeTemperature: 30 })).factors
        .maxDischargeTemperature,
    ).toEqual({ value: 30, source: "entered" });
    expect(
      sizeLithiumStandby(makeInput()).factors.maxDischargeTemperature,
    ).toEqual({ value: 55, source: "default" });
  });
});
