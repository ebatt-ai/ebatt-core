/**
 * LFP-1 composition and the shared 15-case file (EBATT-911 Sprint 3).
 * The case file in ./fixtures/lfp-sizing-cases.json is copied byte for byte to
 * ethospower.ai (C1); it holds data only — no dates, environment or paths.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import cases from "./fixtures/lfp-sizing-cases.json";
import { sizeLithiumStandby } from "@/lib/calculations/server/lithium/capacity-sizing";
import { PROVISIONAL_DEFAULT_CURRENT } from "@/lib/calculations/server/lithium/result-assembly";
import type {
  LithiumSizingFactors,
  LithiumSizingInput,
  LithiumSizingResult,
} from "@/lib/calculations/shared/lithium-sizing-types";

/** JSON imports widen "default"/"entered" to string; cast once. */
const DEFAULTS = cases.defaultFactors as unknown as LithiumSizingFactors;

type Case = (typeof cases.cases)[number];

function inputFor(c: Case): LithiumSizingInput {
  return {
    steps: c.loads,
    cellsInSeries: c.cells,
    systemVoltage: c.systemVoltage,
    temperatureC: c.temperatureC,
    factors: { ...DEFAULTS, ...(c.factors as unknown as Partial<LithiumSizingFactors>) },
  };
}

function caseById(id: string): Case {
  const found = cases.cases.find((c) => c.id === id);
  if (found === undefined) throw new Error(`missing case ${id}`);
  return found;
}

function run(id: string): LithiumSizingResult {
  return sizeLithiumStandby(inputFor(caseById(id)));
}

function defaultInput(overrides: Partial<LithiumSizingInput> = {}): LithiumSizingInput {
  return {
    steps: [{ startTime: 0, endTime: 60, amperes: 10 }],
    cellsInSeries: 15,
    systemVoltage: 48,
    temperatureC: 25,
    factors: { ...DEFAULTS },
    ...overrides,
  };
}

describe("the shared LFP-1 case file", () => {
  it("carries the method version and 15 cases", () => {
    expect(cases.methodVersion).toBe("LFP-2");
    expect(cases.cases).toHaveLength(15);
  });

  for (const c of cases.cases) {
    it(`should reproduce case ${c.id}`, () => {
      const result = sizeLithiumStandby(inputFor(c));
      const e = c.expected;
      expect(result.methodVersion).toBe("LFP-2");
      expect(result.ratedAhOneDecimal).toBe(e.ratedAhOneDecimal);
      expect(result.headlineAh).toBe(e.headlineAh);
      expect(result.governedBy).toBe(e.governedBy);
      expect(result.racks.racksRequired).toBe(e.racksRequired);
      expect(result.racks.racksInstalled).toBe(e.racksInstalled);
      expect(result.ampereHours.ratedAh).toBeCloseTo(e.ampereHourRatedAh, 5);
      expect(result.current.ratedAh).toBeCloseTo(e.currentRatedAh, 5);
      expect(result.ratedAh).toBeCloseTo(e.ratedAh, 5);
      expect(result.racks.cRateOnRequiredRacks).toBeCloseTo(e.cRateOnRequiredRacks, 5);
      const governingRun = result.current.governingRun;
      if (governingRun === null) throw new Error(`${c.id}: no governing current run`);
      expect(governingRun.amperes).toBeCloseTo(e.governingCurrent.amperes, 5);
      expect(governingRun.runSeconds).toBeCloseTo(e.governingCurrent.runSeconds, 5);
      expect(governingRun.ratingC).toBe(e.governingCurrent.ratingC);
      expect(result.steps[result.steps.length - 1].stateOfCharge).toBeCloseTo(
        e.finalStateOfCharge,
        5,
      );
      expect(result.warnings.length > 0).toBe(e.lowChargeWarning);
      if (e.lowChargeCandidateAh === null) {
        expect(result.lowCharge.candidateAh).toBeNull();
      } else {
        expect(result.lowCharge.candidateAh).toBeCloseTo(e.lowChargeCandidateAh, 5);
      }
      expect(result.lowCharge.governingStepIndex).toBe(e.lowChargeGoverningStep);
      expect(result.ampereHours.coldFraction).toBe(e.coldFraction);
      expect(result.factors.coldCapacityFraction.value).toBe(e.coldFraction);
      expect(result.provisional).toBe(e.provisional);
    });
  }
});

describe("the nine PRD headlines", () => {
  const table: Array<[string, number, number]> = [
    ["row-1-48v-15cell", 482.5, 483],
    ["row-2-sequential-115.2v-36cell", 234.5, 235],
    ["row-3-48v-15cell", 173.7, 174],
    ["row-4-48v-15cell", 110, 110],
    ["row-5-48v-15cell", 220, 220],
    ["row-6-115.2v-36cell", 330, 330],
    ["row-2-low-charge-0.3c", 289.3, 290],
    ["row-2-5c-no-cold-figure", 234.5, 235],
    ["row-2-5c-cold-70pct", 335, 335],
  ];

  for (const [id, oneDecimal, headline] of table) {
    it(`should report ${headline} for ${id}`, () => {
      const result = run(id);
      expect(result.ratedAhOneDecimal).toBe(oneDecimal);
      expect(result.headlineAh).toBe(headline);
    });
  }

  it("should report 452.4 / 453 and 5 / 6 racks for the 16-cell row 1", () => {
    const result = run("row-1-16cell-51.2v");
    expect(result.ratedAhOneDecimal).toBe(452.4);
    expect(result.headlineAh).toBe(453);
    expect(result.racks.racksRequired).toBe(5);
    expect(result.racks.racksInstalled).toBe(6);
  });
});

describe("the cold tri-state", () => {
  it("should apply 1.00, source default and both stamps with no figure at 5 C", () => {
    const result = run("row-2-5c-no-cold-figure");
    expect(result.factors.coldCapacityFraction).toEqual({ value: 1, source: "default" });
    expect(result.provisional).toBe(
      "no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed",
    );
  });

  it("should use an entered 70 % as given, source entered, with the current-derate stamp", () => {
    const result = run("row-2-5c-cold-70pct");
    expect(result.factors.coldCapacityFraction).toEqual({ value: 0.7, source: "entered" });
    expect(result.provisional).toBe(
      "current rating not derated for temperature; continuous current rating not entered; 1 C assumed",
    );
  });

  it("should keep an entered 100 % as entered with the current-derate stamp", () => {
    const result = run("row-2-5c-cold-100pct-entered");
    expect(result.factors.coldCapacityFraction).toEqual({ value: 1, source: "entered" });
    expect(result.provisional).toBe(
      "current rating not derated for temperature; continuous current rating not entered; 1 C assumed",
    );
  });

  it("should apply 1.00 with only the default-rating stamp when no figure is given at 25 C", () => {
    const result = run("row-1-48v-15cell");
    expect(result.factors.coldCapacityFraction).toEqual({ value: 1, source: "default" });
    expect(result.provisional).toBe(PROVISIONAL_DEFAULT_CURRENT);
  });
});

describe("factor sources", () => {
  it("should keep a default factor's source", () => {
    expect(run("row-1-48v-15cell").factors.designMargin).toEqual({
      value: 0.1,
      source: "default",
    });
  });

  it("should keep the entered low-charge rating's source", () => {
    expect(run("row-2-low-charge-0.3c").factors.lowChargeContinuousC).toEqual({
      value: 0.3,
      source: "entered",
    });
  });

  it("should normalise the cold value to the applied fraction, not null", () => {
    const result = run("row-1-48v-15cell");
    expect(result.factors.coldCapacityFraction.value).toBe(1);
  });
});

describe("racks", () => {
  it("should report N and N + 1 racks per case", () => {
    expect(run("row-1-48v-15cell").racks.racksRequired).toBe(5);
    expect(run("row-2-sequential-115.2v-36cell").racks.racksRequired).toBe(3);
    expect(run("row-4-48v-15cell").racks.racksRequired).toBe(2);
    expect(run("row-6-115.2v-36cell").racks.racksRequired).toBe(4);
    expect(run("row-2-5c-cold-70pct").racks.racksRequired).toBe(4);
    expect(run("row-1-48v-15cell").racks.cRateOnRequiredRacks).toBeCloseTo(0.083333, 5);
  });

  it("should keep a synthetic exact-100 Ah at one rack thanks to the epsilon", () => {
    const result = sizeLithiumStandby(
      defaultInput({ steps: [{ startTime: 0, endTime: 60, amperes: 69.0909090909091 }] }),
    );
    expect(result.ratedAh).toBeCloseTo(100, 5);
    expect(Math.ceil(result.ratedAh / 100)).toBe(2);
    expect(result.racks.racksRequired).toBe(1);
    expect(result.racks.racksInstalled).toBe(2);
  });
});

describe("working lines", () => {
  it("should emit row 1's ampere-hour line verbatim", () => {
    const result = run("row-1-48v-15cell");
    expect(result.working.ampereHours).toBe(
      "333.4 x 1.10 / (0.95 x 1.00 x 0.80) = 482.5 Ah",
    );
    expect(result.working.sizedBy).toBe("the ampere-hour check");
    expect(result.working.lowCharge).toBeNull();
  });

  it("should emit row 6's current line verbatim", () => {
    const result = run("row-6-115.2v-36cell");
    expect(result.working.current).toBe("300.0 A x 1.10 / 1 C = 330.0 Ah");
    expect(result.working.sizedBy).toBe("the current limit");
  });

  it("should emit the low-charge line when a rating is entered and a step triggers", () => {
    const result = run("row-2-low-charge-0.3c");
    expect(result.working.lowCharge).toContain(
      "162.0 Ah / (0.70 x 0.80 x 1.00) = 289.3 Ah",
    );
    expect(result.working.lowCharge).toContain(
      "120.0 A x 1.10 / 0.3 C = 440.0 Ah; the smaller 289.3 Ah applies",
    );
    expect(result.working.sizedBy).toBe("the low-charge limit");
  });
});

describe("step state of charge", () => {
  it("should compute row 2's last step on the final 234.473684 Ah result", () => {
    const result = run("row-2-sequential-115.2v-36cell");
    const last = result.steps[result.steps.length - 1];
    expect(result.steps[0].cumulativeAhRemoved).toBeCloseTo(160, 5);
    expect(last.cumulativeAhRemoved).toBeCloseTo(162, 5);
    expect(last.stateOfCharge).toBeCloseTo(0.136364, 5);
  });

  it("should compute the low-charge case's last step on the final 289.285714 Ah result", () => {
    const result = run("row-2-low-charge-0.3c");
    expect(result.steps[result.steps.length - 1].stateOfCharge).toBeCloseTo(0.3, 5);
  });
});

describe("the warning text", () => {
  it("should name the trigger step, the C-rate and the state of charge", () => {
    const warning = run("row-2-sequential-115.2v-36cell").warnings[0];
    expect(warning).toContain("step 2");
    expect(warning).toContain("120.0 A");
    expect(warning).toContain("0.51 C");
    expect(warning).toContain("13.6%");
    expect(warning).toContain("below 30%");
  });

  it("should name the entered low-charge rating and its candidate", () => {
    const warning = run("row-2-low-charge-0.3c").warnings[0];
    expect(warning).toContain("0.3 C");
    expect(warning).toContain("289.3 Ah");
  });
});

describe("provisional and serialisability", () => {
  it("should stamp each cold case with the cold and/or current stamp", () => {
    const expected: Record<string, string> = {
      "row-2-5c-no-cold-figure":
        "no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed",
      "row-2-5c-cold-70pct":
        "current rating not derated for temperature; continuous current rating not entered; 1 C assumed",
      "row-2-5c-cold-100pct-entered":
        "current rating not derated for temperature; continuous current rating not entered; 1 C assumed",
    };
    for (const c of cases.cases) {
      const result = sizeLithiumStandby(inputFor(c));
      expect(result.provisional).toBe(expected[c.id] ?? PROVISIONAL_DEFAULT_CURRENT);
    }
  });

  it("should survive a JSON round trip unchanged", () => {
    const result = run("row-1-48v-15cell");
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });
});

/**
 * Sprint 2 reviewer finding M2: the highest-C-among-covering-tier selection,
 * the first-wins tier tie, the multi-trigger candidate and a cold fraction
 * other than 1 in the candidate path.
 */
describe("Sprint 2 M2 — tier selection and multi-trigger candidates", () => {
  const pulse10s = [{ startTime: 0, endTime: 10 / 60, amperes: 200 }];

  it("should credit the higher-C covering tier when two are entered", () => {
    const result = sizeLithiumStandby(
      defaultInput({
        steps: pulse10s,
        factors: {
          ...DEFAULTS,
          shortTimeTiers: {
            value: [
              { cRating: 1.2, durationSeconds: 900 },
              { cRating: 2, durationSeconds: 15 },
            ],
            source: "entered",
          },
        },
      }),
    );
    expect(result.current.ratedAh).toBeCloseTo(110, 5);
    expect(result.current.governingRun?.ratingC).toBe(2);
    expect(result.governedBy).toBe("current");
  });

  it("should keep the first entered tier on an equal-C tie", () => {
    const result = sizeLithiumStandby(
      defaultInput({
        steps: pulse10s,
        factors: {
          ...DEFAULTS,
          shortTimeTiers: {
            value: [
              { cRating: 2, durationSeconds: 15 },
              { cRating: 2, durationSeconds: 30 },
            ],
            source: "entered",
          },
        },
      }),
    );
    expect(result.current.governingRun?.tierDurationSeconds).toBe(15);
  });

  it("should take the largest candidate across two low-charge triggers", () => {
    const result = sizeLithiumStandby(
      defaultInput({
        steps: [
          { startTime: 0, endTime: 480, amperes: 20 },
          { startTime: 480, endTime: 481, amperes: 120 },
          { startTime: 481, endTime: 482, amperes: 120 },
        ],
        factors: {
          ...DEFAULTS,
          lowChargeContinuousC: { value: 0.3, source: "entered" },
        },
      }),
    );
    expect(result.governedBy).toBe("low-charge");
    expect(result.lowCharge.candidateAh).toBeCloseTo(292.857143, 5);
    expect(result.lowCharge.governingStepIndex).toBe(2);
    expect(result.ratedAh).toBeCloseTo(292.857143, 5);
  });

  it("should apply the entered 0.7 cold fraction in the candidate path", () => {
    const result = sizeLithiumStandby(
      defaultInput({
        temperatureC: 5,
        steps: [
          { startTime: 0, endTime: 480, amperes: 20 },
          { startTime: 480, endTime: 481, amperes: 120 },
          { startTime: 481, endTime: 482, amperes: 120 },
        ],
        factors: {
          ...DEFAULTS,
          coldCapacityFraction: { value: 0.7, source: "entered" },
          lowChargeContinuousC: { value: 0.3, source: "entered" },
        },
      }),
    );
    expect(result.ampereHours.ratedAh).toBeCloseTo(339.097744, 5);
    expect(result.lowCharge.candidateAh).toBeCloseTo(418.367347, 5);
    expect(result.lowCharge.governingStepIndex).toBe(2);
    expect(result.ratedAh).toBeCloseTo(418.367347, 5);
  });
});
