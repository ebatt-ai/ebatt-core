/**
 * EBATT-912 Sprint 2 — the optional `currentSteps` list (ADR-077 ruling 4).
 *
 * ADR-077 needs two conversion voltages: `steps` carries the ampere-hour list
 * and `currentSteps` the current-check list. The current check, the low-charge
 * trigger/candidate and the rack C-rate read `currentSteps`; the ampere-hour
 * check and the per-step display stay on `steps`. With the field absent every
 * shipped case is unchanged.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import cases from "./fixtures/lfp-sizing-cases.json";
import { sizeLithiumStandby } from "@/lib/calculations/server/lithium/capacity-sizing";
import {
  LithiumSizingInputError,
  type LithiumSizingFactors,
  type LithiumSizingInput,
} from "@/lib/calculations/shared/lithium-sizing-types";

/** JSON imports widen "default"/"entered" to string; cast once. */
const DEFAULTS = cases.defaultFactors as unknown as LithiumSizingFactors;

function makeInput(overrides: Partial<LithiumSizingInput> = {}): LithiumSizingInput {
  return {
    steps: [{ startTime: 0, endTime: 60, amperes: 10 }],
    cellsInSeries: 15,
    systemVoltage: 48,
    temperatureC: 25,
    factors: { ...DEFAULTS },
    ...overrides,
  };
}

/** 10 A removed over 60 min; the current check evaluates 20 A over the same run. */
const TWO_VOLTAGE_INPUT = makeInput({
  currentSteps: [{ startTime: 0, endTime: 60, amperes: 20 }],
});

describe("the two voltage step lists", () => {
  it("should run the current check on currentSteps while the Ah check stays on steps", () => {
    const result = sizeLithiumStandby(TWO_VOLTAGE_INPUT);
    expect(result.ampereHours.removedAh).toBeCloseTo(10, 9);
    const run = result.current.governingRun;
    if (run === null) throw new Error("expected a governing current run");
    expect(run.amperes).toBeCloseTo(20, 9);
    expect(result.current.ratedAh).toBeCloseTo(22, 9);
    expect(result.governedBy).toBe("current");
    expect(result.ratedAh).toBeCloseTo(22, 9);
  });

  it("should keep the shipped single-list behaviour when currentSteps is absent", () => {
    const result = sizeLithiumStandby(makeInput());
    const run = result.current.governingRun;
    if (run === null) throw new Error("expected a governing current run");
    expect(run.amperes).toBeCloseTo(10, 9);
    expect(result.current.ratedAh).toBeCloseTo(11, 9);
    expect(result.governedBy).toBe("ampere-hours");
    expect(result.ratedAh).toBeCloseTo(14.473684, 5);
  });

  it("should keep the per-step display on the Ah list", () => {
    const result = sizeLithiumStandby(TWO_VOLTAGE_INPUT);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].amperes).toBeCloseTo(10, 9);
  });

  it("should take the racks' C-rate from the current-check largest load", () => {
    const result = sizeLithiumStandby(TWO_VOLTAGE_INPUT);
    expect(result.racks.racksRequired).toBe(1);
    expect(result.racks.racksInstalled).toBe(2);
    expect(result.racks.cRateOnRequiredRacks).toBeCloseTo(0.2, 9);
  });

  it("should trigger the low-charge warning on the current list and size the candidate from it", () => {
    const result = sizeLithiumStandby(
      makeInput({
        steps: [
          { startTime: 0, endTime: 480, amperes: 20 },
          { startTime: 480, endTime: 481, amperes: 120 },
        ],
        currentSteps: [
          { startTime: 0, endTime: 480, amperes: 30 },
          { startTime: 480, endTime: 481, amperes: 180 },
        ],
        cellsInSeries: 36,
        systemVoltage: 115.2,
        factors: {
          ...DEFAULTS,
          lowChargeContinuousC: { value: 1, source: "entered" },
        },
      }),
    );
    expect(result.lowCharge.governingStepIndex).toBe(1);
    expect(result.lowCharge.candidateAh).toBeCloseTo(198, 5);
    expect(result.lowCharge.warning).toContain("180.0 A");
    expect(result.lowCharge.warning).toContain("0.77 C");
    expect(result.lowCharge.warning).toContain("198.0 Ah");
    // The state of charge stays the `steps` figure; the candidate does not govern here.
    expect(result.steps[1].stateOfCharge).toBeCloseTo(0.136364, 5);
    expect(result.governedBy).toBe("ampere-hours");
    expect(result.working.lowCharge).toContain("180.0 A x 1.10 / 1 C = 198.0 Ah");
  });

  it("should reject a currentSteps entry that ends before it starts or is out of order", () => {
    expect(() =>
      sizeLithiumStandby(
        makeInput({ currentSteps: [{ startTime: 0, endTime: 0, amperes: 20 }] }),
      ),
    ).toThrow(LithiumSizingInputError);
    expect(() =>
      sizeLithiumStandby(
        makeInput({
          currentSteps: [
            { startTime: 0, endTime: 60, amperes: 20 },
            { startTime: 30, endTime: 90, amperes: 30 },
          ],
        }),
      ),
    ).toThrow(LithiumSizingInputError);
  });

  it("should enforce the shared length and boundaries of currentSteps (A5)", () => {
    const steps = [
      { startTime: 0, endTime: 480, amperes: 20 },
      { startTime: 480, endTime: 481, amperes: 120 },
    ];
    // A shorter current list is refused as LithiumSizingInputError, not a TypeError.
    expect(() =>
      sizeLithiumStandby(
        makeInput({ steps, currentSteps: [{ startTime: 0, endTime: 480, amperes: 30 }] }),
      ),
    ).toThrow(LithiumSizingInputError);
    // A longer current list is refused too.
    expect(() =>
      sizeLithiumStandby(
        makeInput({
          steps: [{ startTime: 0, endTime: 60, amperes: 10 }],
          currentSteps: [
            { startTime: 0, endTime: 30, amperes: 20 },
            { startTime: 30, endTime: 60, amperes: 30 },
          ],
        }),
      ),
    ).toThrow(LithiumSizingInputError);
    // A shifted boundary at the same length is refused.
    expect(() =>
      sizeLithiumStandby(
        makeInput({
          steps,
          currentSteps: [
            { startTime: 0, endTime: 480, amperes: 30 },
            { startTime: 480, endTime: 482, amperes: 180 },
          ],
        }),
      ),
    ).toThrow(LithiumSizingInputError);
    // The message names currentSteps[i], not steps[i] (the Sprint 2 review's LOW finding).
    expect(() =>
      sizeLithiumStandby(
        makeInput({
          steps,
          currentSteps: [
            { startTime: 0, endTime: 480, amperes: 30 },
            { startTime: 480, endTime: 480, amperes: 180 },
          ],
        }),
      ),
    ).toThrow(/currentSteps\[1\]/);
  });

  it("should leave every shipped case unchanged when currentSteps is absent", () => {
    expect(cases.cases.every((c) => !("currentSteps" in c))).toBe(true);
    for (const c of cases.cases) {
      const result = sizeLithiumStandby({
        steps: c.loads,
        cellsInSeries: c.cells,
        systemVoltage: c.systemVoltage,
        temperatureC: c.temperatureC,
        factors: {
          ...DEFAULTS,
          ...(c.factors as unknown as Partial<LithiumSizingFactors>),
        },
      });
      expect(result.ratedAhOneDecimal).toBe(c.expected.ratedAhOneDecimal);
      expect(result.headlineAh).toBe(c.expected.headlineAh);
      expect(result.governedBy).toBe(c.expected.governedBy);
    }
  });
});
