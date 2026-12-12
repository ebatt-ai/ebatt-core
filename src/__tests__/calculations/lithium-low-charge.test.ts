import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  LOW_CHARGE_WARNING_PREFIX,
  evaluateLowCharge,
} from "@/lib/calculations/server/lithium/low-charge";
import {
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

const ROW_2_INPUT = makeInput({
  steps: [
    { startTime: 0, endTime: 480, amperes: 20 },
    { startTime: 480, endTime: 481, amperes: 120 },
  ],
  cellsInSeries: 36,
  systemVoltage: 115.2,
});

const ROW_2_SIZED_AH = 234.47368421052633;

const ROW_2_FIRST_SENTENCE =
  "Low charge: step 2 draws 120.0 A (0.51 C) and ends at 13.6% charge on the end-of-life and cold basis, below 30%.";

describe("evaluateLowCharge", () => {
  it("should warn on the PRD row 2 case with no rating and no candidate", () => {
    const result = evaluateLowCharge(ROW_2_INPUT, ROW_2_SIZED_AH, 1);
    expect(result.ratingC).toBeNull();
    expect(result.candidateAh).toBeNull();
    expect(result.governingStepIndex).toBeNull();
    expect(result.warning).toBe(
      `${ROW_2_FIRST_SENTENCE} Enter the continuous rating below 30% charge.`,
    );
    expect(result.warning?.startsWith(LOW_CHARGE_WARNING_PREFIX)).toBe(true);
  });

  it("should report the 0.3 C candidate for the PRD row 2 case without claiming it governs", () => {
    const result = evaluateLowCharge(
      makeInput({
        ...ROW_2_INPUT,
        factors: makeFactors({ lowChargeContinuousC: { value: 0.3, source: "entered" } }),
      }),
      ROW_2_SIZED_AH,
      1,
    );
    expect(result.ratingC).toBe(0.3);
    expect(result.candidateAh).toBeCloseTo(289.285714, 5);
    expect(result.governingStepIndex).toBe(1);
    expect(result.warning).toBe(
      `${ROW_2_FIRST_SENTENCE} The 0.3 C low-charge rating gives 289.3 Ah.`,
    );
    expect(result.warning).not.toMatch(/govern/);
  });

  it("should trace from an entered starting charge of 0.9", () => {
    const result = evaluateLowCharge(
      makeInput({ ...ROW_2_INPUT, startingCharge: 0.9 }),
      ROW_2_SIZED_AH,
      1,
    );
    expect(result.warning).toBe(
      "Low charge: step 2 draws 120.0 A (0.51 C) and ends at 3.6% charge on the end-of-life and cold basis, below 30%. Enter the continuous rating below 30% charge.",
    );
    expect(result.candidateAh).toBeNull();
    expect(result.governingStepIndex).toBeNull();
  });

  it("should raise no warning for PRD row 1 or row 6", () => {
    const row1 = evaluateLowCharge(
      makeInput({
        steps: [
          { startTime: 0, endTime: 480, amperes: 41.6666666666667 },
          { startTime: 480, endTime: 481, amperes: 2.5 },
        ],
      }),
      482.51644736842144,
      1,
    );
    expect(row1.warning).toBeNull();
    expect(row1.candidateAh).toBeNull();

    const row6 = evaluateLowCharge(
      makeInput({
        steps: [
          { startTime: 0, endTime: 60, amperes: 10 },
          { startTime: 60, endTime: 61, amperes: 300 },
        ],
        cellsInSeries: 36,
        systemVoltage: 115.2,
      }),
      330,
      1,
    );
    expect(row6.warning).toBeNull();
    expect(row6.candidateAh).toBeNull();
  });

  it("should not trigger exactly at 0.2 C or at 30% state of charge", () => {
    const atWarningLevel = evaluateLowCharge(
      makeInput({ steps: [{ startTime: 0, endTime: 300, amperes: 20 }] }),
      100,
      1,
    );
    expect(atWarningLevel.warning).toBeNull();

    const atThreshold = evaluateLowCharge(
      makeInput({ steps: [{ startTime: 0, endTime: 42, amperes: 100 }] }),
      125,
      1,
    );
    expect(atThreshold.warning).toBeNull();
  });
});
