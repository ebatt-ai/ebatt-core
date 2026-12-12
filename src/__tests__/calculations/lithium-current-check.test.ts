import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  joinedRunSeconds,
  sizeLithiumCurrents,
} from "@/lib/calculations/server/lithium/current-check";
import {
  type LithiumLoadStep,
  type LithiumShortTimeTier,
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

function pulseTrain(
  pulses: number,
  onSeconds: number,
  gapSeconds: number,
  amperes: number,
): LithiumLoadStep[] {
  const steps: LithiumLoadStep[] = [];
  let seconds = 0;
  for (let index = 0; index < pulses; index += 1) {
    steps.push({
      startTime: seconds / 60,
      endTime: (seconds + onSeconds) / 60,
      amperes,
    });
    seconds += onSeconds + gapSeconds;
  }
  return steps;
}

const TWO_C_FIFTEEN_SECONDS: readonly LithiumShortTimeTier[] = [
  { cRating: 2, durationSeconds: 15 },
];

describe("sizeLithiumCurrents", () => {
  it("should rate the PRD row 1 runs at 45.833333 Ah and 2.75 Ah", () => {
    const check = sizeLithiumCurrents(
      makeInput({
        steps: [
          { startTime: 0, endTime: 480, amperes: 41.6666666666667 },
          { startTime: 480, endTime: 481, amperes: 2.5 },
        ],
      }),
    );
    expect(check.runs).toHaveLength(2);
    expect(check.runs[0].amperes).toBe(41.6666666666667);
    expect(check.runs[0].runSeconds).toBeCloseTo(28800, 6);
    expect(check.runs[0].ratingC).toBe(1);
    expect(check.runs[0].tierDurationSeconds).toBeNull();
    expect(check.runs[0].ratedAh).toBeCloseTo(45.833333, 5);
    expect(check.runs[1].ratedAh).toBeCloseTo(2.75, 5);
    expect(check.governingRun?.amperes).toBe(41.6666666666667);
    expect(check.ratedAh).toBeCloseTo(45.833333, 5);
  });

  it("should rate the PRD row 2 runs at 22 Ah and 132 Ah, governing 132 Ah", () => {
    const check = sizeLithiumCurrents(
      makeInput({
        steps: [
          { startTime: 0, endTime: 480, amperes: 20 },
          { startTime: 480, endTime: 481, amperes: 120 },
        ],
        cellsInSeries: 36,
        systemVoltage: 115.2,
      }),
    );
    expect(check.runs[0].runSeconds).toBeCloseTo(28860, 6);
    expect(check.runs[0].ratedAh).toBeCloseTo(22, 6);
    expect(check.runs[1].runSeconds).toBeCloseTo(60, 6);
    expect(check.runs[1].ratedAh).toBeCloseTo(132, 6);
    expect(check.governingRun?.amperes).toBe(120);
    expect(check.ratedAh).toBeCloseTo(132, 6);
  });

  it("should rate the PRD rows 3 to 6 by their own runs", () => {
    const row3 = sizeLithiumCurrents(
      makeInput({ steps: [{ startTime: 0, endTime: 240, amperes: 30 }] }),
    );
    expect(row3.runs[0].runSeconds).toBeCloseTo(14400, 6);
    expect(row3.runs[0].ratedAh).toBeCloseTo(33, 6);

    const row4 = sizeLithiumCurrents(
      makeInput({ steps: [{ startTime: 0, endTime: 30, amperes: 100 }] }),
    );
    expect(row4.runs[0].runSeconds).toBeCloseTo(1800, 6);
    expect(row4.runs[0].ratedAh).toBeCloseTo(110, 5);

    const row5 = sizeLithiumCurrents(
      makeInput({ steps: [{ startTime: 0, endTime: 15, amperes: 200 }] }),
    );
    expect(row5.runs[0].runSeconds).toBeCloseTo(900, 6);
    expect(row5.runs[0].ratedAh).toBeCloseTo(220, 5);

    const row6 = sizeLithiumCurrents(
      makeInput({
        steps: [
          { startTime: 0, endTime: 60, amperes: 10 },
          { startTime: 60, endTime: 61, amperes: 300 },
        ],
        cellsInSeries: 36,
        systemVoltage: 115.2,
      }),
    );
    expect(row6.runs[0].runSeconds).toBeCloseTo(3660, 6);
    expect(row6.runs[0].ratedAh).toBeCloseTo(11, 6);
    expect(row6.runs[1].runSeconds).toBeCloseTo(60, 6);
    expect(row6.runs[1].ratedAh).toBeCloseTo(330, 6);
    expect(row6.governingRun?.amperes).toBe(300);
    expect(row6.ratedAh).toBeCloseTo(330, 6);
  });

  it("should give the same 40 s run for one step and for two adjacent 20 s steps", () => {
    const oneStep = sizeLithiumCurrents(
      makeInput({ steps: [{ startTime: 0, endTime: 0.6666666666666666, amperes: 200 }] }),
    );
    const twoSteps = sizeLithiumCurrents(
      makeInput({
        steps: [
          { startTime: 0, endTime: 0.3333333333333333, amperes: 200 },
          { startTime: 0.3333333333333333, endTime: 0.6666666666666666, amperes: 200 },
        ],
      }),
    );
    expect(oneStep.runs).toHaveLength(1);
    expect(twoSteps.runs).toHaveLength(1);
    expect(oneStep.runs[0].runSeconds).toBeCloseTo(40, 6);
    expect(twoSteps.runs[0].runSeconds).toBeCloseTo(40, 6);
    expect(oneStep.runs[0].ratedAh).toBeCloseTo(220, 5);
    expect(twoSteps.runs[0].ratedAh).toBeCloseTo(220, 5);
  });

  it("should not credit the 2 C tier when the pulse train joins to 538 s", () => {
    const check = sizeLithiumCurrents(
      makeInput({
        steps: pulseTrain(20, 25, 2, 200),
        factors: makeFactors({
          shortTimeTiers: { value: TWO_C_FIFTEEN_SECONDS, source: "entered" },
        }),
      }),
    );
    expect(check.runs).toHaveLength(1);
    expect(check.runs[0].runSeconds).toBeCloseTo(538, 6);
    expect(check.runs[0].ratingC).toBe(1);
    expect(check.runs[0].tierDurationSeconds).toBeNull();
    expect(check.runs[0].ratedAh).toBeCloseTo(220, 5);
    expect(check.ratedAh).toBeCloseTo(220, 5);
  });

  it("should credit the 2 C tier for a single 10 s pulse", () => {
    const check = sizeLithiumCurrents(
      makeInput({
        steps: [{ startTime: 0, endTime: 0.16666666666666666, amperes: 200 }],
        factors: makeFactors({
          shortTimeTiers: { value: TWO_C_FIFTEEN_SECONDS, source: "entered" },
        }),
      }),
    );
    expect(check.runs[0].runSeconds).toBeCloseTo(10, 6);
    expect(check.runs[0].ratingC).toBe(2);
    expect(check.runs[0].tierDurationSeconds).toBe(15);
    expect(check.runs[0].ratedAh).toBeCloseTo(110, 5);
  });

  it("should honour an explicit recovery: 15 s joins the pulse train, 1 s does not", () => {
    const joined = sizeLithiumCurrents(
      makeInput({
        steps: pulseTrain(20, 25, 2, 200),
        factors: makeFactors({
          shortTimeTiers: { value: TWO_C_FIFTEEN_SECONDS, source: "entered" },
          recoverySeconds: { value: 15, source: "entered" },
        }),
      }),
    );
    expect(joined.runs[0].runSeconds).toBeCloseTo(538, 6);
    expect(joined.runs[0].ratingC).toBe(1);
    expect(joined.runs[0].ratedAh).toBeCloseTo(220, 5);

    const split = sizeLithiumCurrents(
      makeInput({
        steps: pulseTrain(20, 25, 2, 200),
        factors: makeFactors({
          shortTimeTiers: { value: TWO_C_FIFTEEN_SECONDS, source: "entered" },
          recoverySeconds: { value: 1, source: "entered" },
        }),
      }),
    );
    expect(split.runs[0].runSeconds).toBeCloseTo(25, 6);
    expect(split.runs[0].ratingC).toBe(1);
    expect(split.runs[0].ratedAh).toBeCloseTo(220, 5);
  });

  it("should join contiguous steps at one current even with a zero recovery", () => {
    const check = sizeLithiumCurrents(
      makeInput({
        steps: [
          { startTime: 0, endTime: 30, amperes: 100 },
          { startTime: 30, endTime: 60, amperes: 100 },
        ],
        factors: makeFactors({ recoverySeconds: { value: 0, source: "entered" } }),
      }),
    );
    expect(check.runs).toHaveLength(1);
    expect(check.runs[0].runSeconds).toBeCloseTo(3600, 6);
    expect(check.runs[0].ratedAh).toBeCloseTo(110, 5);
  });
});

describe("joinedRunSeconds", () => {
  it("should measure the maximal at-or-above interval including a higher contiguous step", () => {
    const steps: readonly LithiumLoadStep[] = [
      { startTime: 0, endTime: 480, amperes: 20 },
      { startTime: 480, endTime: 481, amperes: 120 },
    ];
    expect(joinedRunSeconds(steps, 20, 0)).toBeCloseTo(28860, 6);
    expect(joinedRunSeconds(steps, 120, 0)).toBeCloseTo(60, 6);
  });
});
