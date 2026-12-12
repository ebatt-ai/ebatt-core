/**
 * EBATT-941 Sprint 4 (spec §5 cases 1–6): the lead-acid 100-hour basis, the
 * ambiguity/refusal texts, the string count and the fictional §8.A vector.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  parallelStrings,
  resolveLeadAcid100h,
} from "@/lib/calculations/server/raps/chemistry";
import { sizeRaps } from "@/lib/calculations/server/raps/size-raps";
import {
  RapsSizingInputError,
  type RapsLeadAcidProduct,
  type RapsSizingInput,
} from "@/lib/calculations/shared/raps-types";

const dailyLoad = [
  { startMinute: 0, endMinute: 720, watts: 1000 },
  { startMinute: 720, endMinute: 1440, watts: 500 },
];

function product(overrides: Partial<RapsLeadAcidProduct> = {}): RapsLeadAcidProduct {
  return {
    modelName: "Test block",
    chemistry: "VRLA",
    nominalCapacityAh: 400,
    capacityRateHours: 100,
    dischargeRates: {},
    ...overrides,
  };
}

function leadAcidBody(overrides: Partial<RapsSizingInput> = {}): RapsSizingInput {
  return {
    chemistry: "vrla",
    systemVoltage: 48,
    temperature: 25,
    dailyLoad,
    daysOfAutonomy: 3,
    maxDepthOfDischarge: 0.7,
    dailyDepthOfDischargeLimit: 0.2,
    ...overrides,
  };
}

function fictionalBody(): RapsSizingInput {
  return leadAcidBody({
    temperatureDerate: 0.9,
    surgeDemand: { watts: 6000, seconds: 5 },
    leadAcidShortTimeRating: { amps: 200, seconds: 10 },
    ratedAh100h: 400,
    cycleLife: {
      cycles: 1500,
      rateC: 0.5,
      temperatureC: 25,
      depthOfDischarge: 0.5,
      endOfHealthFraction: 0.8,
    },
    designLifeYears: 10,
  });
}

describe("resolveLeadAcid100h (3.4.7.3 basis)", () => {
  it("1. an entered ratedAh100h wins over a 100-hour catalogue basis", () => {
    const result = resolveLeadAcid100h(
      leadAcidBody({
        ratedAh100h: 400,
        leadAcidProduct: product({ nominalCapacityAh: 500 }),
      }),
    );
    expect(result).toEqual({ value: 400, source: "entered" });
  });

  it("2. a capacity_rate_hours = 100 catalogue row yields its nominal capacity", () => {
    const result = resolveLeadAcid100h(
      leadAcidBody({ leadAcidProduct: product({ nominalCapacityAh: 400 }) }),
    );
    expect(result).toEqual({ value: 400, source: "catalogue" });
  });

  it("3. a unique 6000-minute discharge row yields amps x 100", () => {
    const result = resolveLeadAcid100h(
      leadAcidBody({
        leadAcidProduct: product({
          capacityRateHours: 20,
          dischargeRates: { "1.80": { "6000": 4 } },
        }),
      }),
    );
    expect(result).toEqual({ value: 400, source: "catalogue" });
  });

  it("4. two distinct 6000-minute rates are refused as ambiguous", () => {
    const body = leadAcidBody({
      leadAcidProduct: product({
        capacityRateHours: 20,
        dischargeRates: { "1.75": { "6000": 4 }, "1.80": { "6000": 4.5 } },
      }),
    });
    expect(() => resolveLeadAcid100h(body)).toThrow(RapsSizingInputError);
    expect(() => resolveLeadAcid100h(body)).toThrow(
      "100-hour capacity is ambiguous: the discharge table prints more than one 100-hour rate",
    );
  });

  it("5. no 100-hour form is refused with the exact text, before any sizing", () => {
    const body = leadAcidBody({
      leadAcidProduct: product({ capacityRateHours: 20, dischargeRates: {} }),
    });
    const message = "no 100-hour capacity: cycling duty cannot be sized";
    expect(() => resolveLeadAcid100h(body)).toThrow(message);
    expect(() => sizeRaps(body)).toThrow(message);
  });
});

describe("sizeRaps lead-acid", () => {
  it("6. rounds 2,083.333 required Ah to 6 strings / 2,400 Ah and governs by daily depth", () => {
    expect(parallelStrings(2083.333, 400)).toBe(6);
    expect(6 * 400).toBe(2400);

    const result = sizeRaps(fictionalBody());
    expect(result.dailyEnergyWh).toBe(18000);
    expect(result.ratedAh.toFixed(3)).toBe("2083.333");
    expect(result.ratedAhOneDecimal).toBe(2083.3);
    expect(result.checks.energyStorage.requiredAh.toFixed(3)).toBe("1785.714");
    expect(result.parallelStrings).toBe(6);
    expect(result.installedAh).toBe(2400);
    expect(result.headlineAh).toBe(2400);
    expect(result.governedBy).toBe("daily-depth");
    expect(result.cycleLife.status).toBe("exceeded");
  });

  it("prints the no-margin statement first when no design margin is entered (operator amendment)", () => {
    const result = sizeRaps(fictionalBody());
    expect(Object.keys(result.working)[0]).toBe("designMarginNote");
    expect(result.working.designMarginNote).toBe(
      "No design margin applied (ADR-078: none by default; enter designMargin to add one).",
    );
    expect(result.warnings).not.toContain(
      "No design margin applied (ADR-078: none by default; enter designMargin to add one).",
    );
    expect(result.notChecked).not.toContain(
      "No design margin applied (ADR-078: none by default; enter designMargin to add one).",
    );
  });

  it("omits the no-margin statement and shows the entered margin in the working lines", () => {
    const result = sizeRaps(leadAcidBody({ designMargin: 0.05, ratedAh100h: 400 }));
    expect(result.working).not.toHaveProperty("designMarginNote");
    expect(result.working.energyStorage).toContain("x 1.05");
  });
});
