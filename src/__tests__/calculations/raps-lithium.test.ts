/**
 * EBATT-941 Sprint 4 (spec §5 cases 7–9 plus the plan's temperature-table
 * extension K): the LFP-only guard, the disclosed LFP-2 defaults, the current
 * check under the RAPS margin, and the entered current-rating table.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { sizeRaps } from "@/lib/calculations/server/raps/size-raps";
import {
  RapsSizingInputError,
  type RapsSizingInput,
} from "@/lib/calculations/shared/raps-types";

const dailyLoad = [
  { startMinute: 0, endMinute: 720, watts: 1000 },
  { startMinute: 720, endMinute: 1440, watts: 500 },
];

function lithiumBody(overrides: Partial<RapsSizingInput> = {}): RapsSizingInput {
  return {
    chemistry: "lithium",
    systemVoltage: 48,
    temperature: 10,
    dailyLoad,
    daysOfAutonomy: 3,
    dailyDepthOfDischargeLimit: 0.4,
    ...overrides,
  };
}

describe("sizeRaps lithium chemistry", () => {
  it("7. refuses NMC with the CYC-1 text and accepts LFP and LiFePO4", () => {
    const nmc = lithiumBody({ lithium: { cellChemistry: "NMC" } });
    expect(() => sizeRaps(nmc)).toThrow(RapsSizingInputError);
    expect(() => sizeRaps(nmc)).toThrow(
      'Cell chemistry "NMC" is not sized by CYC-1: LFP only',
    );

    expect(sizeRaps(lithiumBody({ lithium: { cellChemistry: "LFP" } })).chemistry).toBe(
      "lithium",
    );
    expect(
      sizeRaps(lithiumBody({ lithium: { cellChemistry: "LiFePO4" } })).chemistry,
    ).toBe("lithium");
  });

  it("8. discloses usable 0.80, EOL 0.80, cold null and 1 C as defaults", () => {
    const result = sizeRaps(lithiumBody({ temperature: 10 }));
    expect(result.factors.usableFraction).toEqual({ value: 0.8, source: "default" });
    expect(result.factors.endOfLifeFraction).toEqual({ value: 0.8, source: "default" });
    expect(result.factors.coldCapacityFraction).toEqual({ value: null, source: "default" });
    expect(result.factors.continuousC).toEqual({ value: 1, source: "default" });
    expect(result.provisional).toContain("no cold derate applied");
    expect(result.provisional).toContain(
      "continuous current rating not entered; 1 C assumed",
    );
  });

  it("9. lets the LFP-2 current check govern and records the whole check", () => {
    const result = sizeRaps(
      lithiumBody({
        dailyLoad: [{ startMinute: 0, endMinute: 1, watts: 1000 }],
        daysOfAutonomy: 1,
        temperature: 25,
        lithium: { continuousC: 0.5 },
      }),
    );
    const current = result.checks.current;
    expect(current).not.toBeNull();
    expect(current?.requiredAh).toBeCloseTo(1000 / 48 / 0.5, 9);
    expect(current?.requiredAh.toFixed(3)).toBe("41.667");
    expect(current?.current.governingRun?.amperes).toBeCloseTo(1000 / 48, 9);
    expect(current?.current.governingRun?.ratingC).toBe(0.5);
    expect(current?.clauses).toContain("3.4.7.4");
    expect(result.governedBy).toBe("current");
  });

  it("K. applies an entered current-rating table and refuses it beside continuousC", () => {
    const applied = sizeRaps(
      lithiumBody({
        temperature: 25,
        lithium: { currentRatingByTemperature: [{ temperatureC: 25, continuousC: 0.5 }] },
      }),
    );
    expect(applied.factors.continuousC).toEqual({ value: 0.5, source: "entered" });
    expect(applied.provisional).toBeNull();

    const both = lithiumBody({
      temperature: 25,
      lithium: {
        continuousC: 0.5,
        currentRatingByTemperature: [{ temperatureC: 25, continuousC: 0.5 }],
      },
    });
    expect(() => sizeRaps(both)).toThrow(RapsSizingInputError);
    expect(() => sizeRaps(both)).toThrow(/not both/);
  });

  it("K2. applies the temperature-table rating to the surge check and its warning", () => {
    const result = sizeRaps(
      lithiumBody({
        temperature: 25,
        surgeDemand: { watts: 6000, seconds: 5 },
        lithium: { currentRatingByTemperature: [{ temperatureC: 25, continuousC: 0.5 }] },
      }),
    );
    expect(result.factors.continuousC).toEqual({ value: 0.5, source: "entered" });
    expect(result.checks.surge?.detail).toContain("/ 0.5 C");
    expect(result.checks.surge?.requiredAh).toBe(250);
    expect(result.warnings.some((line) => line.includes("continuous 0.5 C rating"))).toBe(true);
  });
});
