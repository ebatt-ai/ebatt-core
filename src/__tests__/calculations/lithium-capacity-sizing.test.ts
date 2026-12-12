import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  headlineFromOneDecimal,
  roundToOneDecimal,
  sizeLithiumAmpereHours,
  totalAhRemoved,
  validateLithiumSizingInput,
} from "@/lib/calculations/server/lithium/capacity-sizing";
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

function makeFactors(overrides: Partial<LithiumSizingFactors> = {}): LithiumSizingFactors {
  return { ...DEFAULT_FACTORS, ...overrides };
}

function expectReject(input: LithiumSizingInput, message: RegExp): void {
  expect(() => validateLithiumSizingInput(input)).toThrow(LithiumSizingInputError);
  expect(() => validateLithiumSizingInput(input)).toThrow(message);
}

describe("sizeLithiumAmpereHours", () => {
  it("should size the PRD row 1 case at 482.516447 Ah", () => {
    const check = sizeLithiumAmpereHours(
      makeInput({
        steps: [
          { startTime: 0, endTime: 480, amperes: 41.6666666666667 },
          { startTime: 480, endTime: 481, amperes: 2.5 },
        ],
        cellsInSeries: 15,
        systemVoltage: 48,
      }),
      1,
    );
    expect(check.removedAh).toBeCloseTo(333.375, 5);
    expect(check.ratedAh).toBeCloseTo(482.516447, 5);
    expect(check.coldFraction).toBe(1);
  });

  it("should size the PRD row 2 sequential case at 234.473684 Ah", () => {
    const check = sizeLithiumAmpereHours(
      makeInput({
        steps: [
          { startTime: 0, endTime: 480, amperes: 20 },
          { startTime: 480, endTime: 481, amperes: 120 },
        ],
        cellsInSeries: 36,
        systemVoltage: 115.2,
      }),
      1,
    );
    expect(check.removedAh).toBe(162);
    expect(check.ratedAh).toBeCloseTo(234.473684, 5);
  });

  it("should size PRD rows 3 to 6", () => {
    const row3 = sizeLithiumAmpereHours(
      makeInput({ steps: [{ startTime: 0, endTime: 240, amperes: 30 }] }),
      1,
    );
    expect(row3.removedAh).toBe(120);
    expect(row3.ratedAh).toBeCloseTo(173.684211, 5);

    const row4 = sizeLithiumAmpereHours(
      makeInput({ steps: [{ startTime: 0, endTime: 30, amperes: 100 }] }),
      1,
    );
    expect(row4.removedAh).toBe(50);
    expect(row4.ratedAh).toBeCloseTo(72.368421, 5);

    const row5 = sizeLithiumAmpereHours(
      makeInput({ steps: [{ startTime: 0, endTime: 15, amperes: 200 }] }),
      1,
    );
    expect(row5.removedAh).toBe(50);
    expect(row5.ratedAh).toBeCloseTo(72.368421, 5);

    const row6 = sizeLithiumAmpereHours(
      makeInput({
        steps: [
          { startTime: 0, endTime: 60, amperes: 10 },
          { startTime: 60, endTime: 61, amperes: 300 },
        ],
        cellsInSeries: 36,
        systemVoltage: 115.2,
      }),
      1,
    );
    expect(row6.removedAh).toBe(15);
    expect(row6.ratedAh).toBeCloseTo(21.710526, 5);
  });

  it("should size the 16-cell variation of row 1 at 452.359169 Ah", () => {
    const check = sizeLithiumAmpereHours(
      makeInput({
        steps: [
          { startTime: 0, endTime: 480, amperes: 39.0625 },
          { startTime: 480, endTime: 481, amperes: 2.34375 },
        ],
        cellsInSeries: 16,
        systemVoltage: 51.2,
      }),
      1,
    );
    expect(check.removedAh).toBeCloseTo(312.539063, 5);
    expect(check.ratedAh).toBeCloseTo(452.359169, 5);
  });
});

describe("totalAhRemoved", () => {
  it("should sum each step's own ampere-hours, not a mean current times the duration", () => {
    const removed = totalAhRemoved([
      { startTime: 0, endTime: 60, amperes: 20 },
      { startTime: 60, endTime: 66, amperes: 100 },
    ]);
    expect(removed).toBeCloseTo(30, 5);
    expect(removed).not.toBeCloseTo(66, 5);
  });
});

describe("rounding", () => {
  it("should round the figure to one decimal and take its ceiling for the headline", () => {
    const pairs: readonly [number, number, number][] = [
      [482.516447, 482.5, 483],
      [110.00000000000001, 110, 110],
      [289.285714, 289.3, 290],
      [334.962406, 335, 335],
      [220.00000000000003, 220, 220],
    ];
    pairs.forEach(([value, oneDecimal, headline]) => {
      expect(roundToOneDecimal(value)).toBe(oneDecimal);
      expect(headlineFromOneDecimal(value)).toBe(headline);
    });
  });
});

describe("validateLithiumSizingInput", () => {
  it("should reject an empty step list", () => {
    expectReject(makeInput({ steps: [] }), /at least one step/);
  });

  it("should reject a step whose endTime is not after its startTime", () => {
    expectReject(
      makeInput({ steps: [{ startTime: 10, endTime: 10, amperes: 10 }] }),
      /steps\[0\]\.endTime/,
    );
  });

  it("should reject steps out of time order or overlapping", () => {
    expectReject(
      makeInput({
        steps: [
          { startTime: 10, endTime: 20, amperes: 10 },
          { startTime: 0, endTime: 5, amperes: 10 },
        ],
      }),
      /steps\[1\].*out of time order/,
    );
    expectReject(
      makeInput({
        steps: [
          { startTime: 0, endTime: 10, amperes: 10 },
          { startTime: 5, endTime: 15, amperes: 10 },
        ],
      }),
      /steps\[1\].*overlaps/,
    );
  });

  it("should accept a step that starts exactly at the previous step's end", () => {
    const input = makeInput({
      steps: [
        { startTime: 0, endTime: 10, amperes: 10 },
        { startTime: 10, endTime: 20, amperes: 10 },
      ],
    });
    expect(() => validateLithiumSizingInput(input)).not.toThrow();
  });

  it("should reject negative amperes", () => {
    expectReject(
      makeInput({ steps: [{ startTime: 0, endTime: 10, amperes: -1 }] }),
      /steps\[0\]\.amperes.*negative/,
    );
  });

  it("should reject non-finite numbers in a step and a factor", () => {
    expectReject(
      makeInput({ steps: [{ startTime: 0, endTime: 10, amperes: Number.NaN }] }),
      /steps\[0\]\.amperes.*finite/,
    );
    expectReject(
      makeInput({ steps: [{ startTime: 0, endTime: 10, amperes: Number.POSITIVE_INFINITY }] }),
      /steps\[0\]\.amperes.*finite/,
    );
    expectReject(
      makeInput({ factors: makeFactors({ designMargin: { value: Number.NaN, source: "default" } }) }),
      /designMargin.*finite/,
    );
    expectReject(
      makeInput({
        factors: makeFactors({ rackAh: { value: Number.POSITIVE_INFINITY, source: "default" } }),
      }),
      /rackAh.*finite/,
    );
  });

  it("should reject non-positive cellsInSeries and systemVoltage", () => {
    expectReject(makeInput({ cellsInSeries: 0 }), /cellsInSeries.*positive/);
    expectReject(makeInput({ systemVoltage: -1 }), /systemVoltage.*positive/);
  });

  it("should reject a design margin outside [0, 1]", () => {
    expectReject(
      makeInput({ factors: makeFactors({ designMargin: { value: -0.1, source: "entered" } }) }),
      /designMargin.*\[0, 1\]/,
    );
    expectReject(
      makeInput({ factors: makeFactors({ designMargin: { value: 1.1, source: "entered" } }) }),
      /designMargin.*\[0, 1\]/,
    );
  });

  it("should reject capacity fractions outside (0, 1]", () => {
    expectReject(
      makeInput({ factors: makeFactors({ usableFraction: { value: 0, source: "entered" } }) }),
      /usableFraction.*\(0, 1\]/,
    );
    expectReject(
      makeInput({ factors: makeFactors({ endOfLifeFraction: { value: 1.1, source: "entered" } }) }),
      /endOfLifeFraction.*\(0, 1\]/,
    );
    expectReject(
      makeInput({
        factors: makeFactors({ coldCapacityFraction: { value: 0, source: "entered" } }),
      }),
      /coldCapacityFraction.*\(0, 1\]/,
    );
  });

  it("should reject non-positive continuousC and rackAh", () => {
    expectReject(
      makeInput({ factors: makeFactors({ continuousC: { value: 0, source: "entered" } }) }),
      /continuousC.*positive/,
    );
    expectReject(
      makeInput({ factors: makeFactors({ rackAh: { value: 0, source: "entered" } }) }),
      /rackAh.*positive/,
    );
  });

  it("should reject more than three tiers, a tier not above continuousC and a zero duration", () => {
    expectReject(
      makeInput({
        factors: makeFactors({
          shortTimeTiers: {
            value: [
              { cRating: 2, durationSeconds: 15 },
              { cRating: 1.5, durationSeconds: 30 },
              { cRating: 1.2, durationSeconds: 900 },
              { cRating: 1.1, durationSeconds: 1200 },
            ],
            source: "entered",
          },
        }),
      }),
      /shortTimeTiers.*at most three/,
    );
    expectReject(
      makeInput({
        factors: makeFactors({
          shortTimeTiers: { value: [{ cRating: 1, durationSeconds: 15 }], source: "entered" },
        }),
      }),
      /shortTimeTiers\[0\]\.cRating.*above continuousC/,
    );
    expectReject(
      makeInput({
        factors: makeFactors({
          shortTimeTiers: { value: [{ cRating: 2, durationSeconds: 0 }], source: "entered" },
        }),
      }),
      /shortTimeTiers\[0\]\.durationSeconds.*positive/,
    );
  });

  it("should reject a negative recovery time and a non-positive low-charge rating", () => {
    expectReject(
      makeInput({ factors: makeFactors({ recoverySeconds: { value: -1, source: "entered" } }) }),
      /recoverySeconds.*negative/,
    );
    expectReject(
      makeInput({
        factors: makeFactors({ lowChargeContinuousC: { value: 0, source: "entered" } }),
      }),
      /lowChargeContinuousC.*positive/,
    );
    expectReject(
      makeInput({
        factors: makeFactors({ lowChargeContinuousC: { value: -0.3, source: "entered" } }),
      }),
      /lowChargeContinuousC.*positive/,
    );
  });

  it("should accept a design margin of 0 and a usable fraction of 1", () => {
    const input = makeInput({
      factors: makeFactors({
        designMargin: { value: 0, source: "entered" },
        usableFraction: { value: 1, source: "entered" },
        endOfLifeFraction: { value: 1, source: "entered" },
      }),
    });
    expect(() => validateLithiumSizingInput(input)).not.toThrow();
  });
});
