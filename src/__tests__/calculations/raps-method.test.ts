/**
 * EBATT-941 Sprint 3: generator control points, surge, temperature and the
 * internal checks orchestrator (spec §5 Sprint 3 cases 1–7 plus the plan's
 * binding extensions A–D). The public `sizeRaps` result is Sprint 4.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { resolveAutonomyAndDepth } from "@/lib/calculations/server/raps/generator";
import {
  sizeRapsChecks,
  type RapsChecksInput,
} from "@/lib/calculations/server/raps/size-raps";
import { sizeSurge } from "@/lib/calculations/server/raps/surge";
import { RapsSizingInputError } from "@/lib/calculations/shared/raps-types";

const dailyLoad = [
  { startMinute: 0, endMinute: 720, watts: 1000 },
  { startMinute: 720, endMinute: 1440, watts: 500 },
];

function leadAcid(overrides: Partial<RapsChecksInput> = {}): RapsChecksInput {
  return {
    chemistry: "vrla",
    systemVoltage: 48,
    temperature: 25,
    dailyLoad,
    daysOfAutonomy: 3,
    maxDepthOfDischarge: 0.5,
    dailyDepthOfDischargeLimit: 0.2,
    temperatureDerate: 0.9,
    ...overrides,
  };
}

function lithium(overrides: Partial<RapsChecksInput> = {}): RapsChecksInput {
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

describe("resolveAutonomyAndDepth (3.4.7.6 / 3.4.7.7)", () => {
  it("1. derives autonomy 2 d and depth 0.50 from generator control points", () => {
    const body = leadAcid({
      daysOfAutonomy: undefined,
      maxDepthOfDischarge: undefined,
      generatorControlPoints: { startSoc: 0.4, stopSoc: 0.9, serviceIntervalDays: 2 },
    });
    const resolved = resolveAutonomyAndDepth(body);
    expect(resolved.daysOfAutonomy).toEqual({ value: 2, source: "entered" });
    expect(resolved.maxDepthOfDischarge.value).toBeCloseTo(0.5, 9);
    expect(resolved.maxDepthOfDischarge.source).toBe("entered");
    expect(resolved.generator).toEqual(body.generatorControlPoints);

    const checks = sizeRapsChecks(body);
    expect(checks.energyStorage.clauses).toContain("3.4.7.7");
  });

  it("2. refuses generator points beside a direct autonomy or depth limit", () => {
    expect(() =>
      resolveAutonomyAndDepth(
        leadAcid({
          generatorControlPoints: { startSoc: 0.4, stopSoc: 0.9, serviceIntervalDays: 2 },
        }),
      ),
    ).toThrow(RapsSizingInputError);
  });
});

describe("sizeSurge (3.4.7.4)", () => {
  it("3. sizes lead-acid 6,000 W / 48 V / 200 A 10 s / 400 Ah block at 400 Ah", () => {
    const check = sizeSurge({
      chemistry: "vrla",
      systemVoltage: 48,
      designMargin: 0,
      surgeDemand: { watts: 6000, seconds: 5 },
      leadAcidBlockAh: 400,
      leadAcidRating: { amps: 200, seconds: 10 },
    });
    expect(check).not.toBeNull();
    expect(check?.requiredAh).toBe(400);
    expect(check?.detail).toBe("125.0 A x 1.00 / 200 A = 1 string(s) x 400 Ah = 400.0 Ah");
  });

  it("4. reports a 30 s surge against a 10 s rating as not checked with the reason", () => {
    const checks = sizeRapsChecks(
      leadAcid({
        surgeDemand: { watts: 6000, seconds: 30 },
        leadAcidShortTimeRating: { amps: 200, seconds: 10 },
        leadAcidBlockAh: 400,
      }),
    );
    expect(checks.surge).toBeNull();
    expect(checks.notChecked).toContain(
      "surge: the short-time rating (10 s) is shorter than the surge (30 s)",
    );
  });

  it("5. sizes lithium at 2 C for 15 s and warns when only the continuous rating covers", () => {
    const covered = sizeRapsChecks(
      lithium({
        surgeDemand: { watts: 6000, seconds: 5 },
        lithium: { shortTimeTiers: [{ cRating: 2, durationSeconds: 15 }] },
      }),
    );
    expect(covered.surge).not.toBeNull();
    expect(covered.surge?.requiredAh).toBeCloseTo(62.5, 9);

    const fallback = sizeRapsChecks(
      lithium({
        surgeDemand: { watts: 6000, seconds: 20 },
        lithium: { shortTimeTiers: [{ cRating: 2, durationSeconds: 15 }] },
      }),
    );
    expect(fallback.surge?.requiredAh).toBeCloseTo(125, 9);
    expect(
      fallback.warnings.some((warning) => warning.startsWith("surge:") && warning.includes("1 C")),
    ).toBe(true);
  });
});

describe("sizeRapsChecks temperature and governor", () => {
  it("6. discloses a missing lead-acid derate as factor 1.00 with a warning", () => {
    const checks = sizeRapsChecks(leadAcid({ temperatureDerate: undefined }));
    expect(checks.temperature).toEqual({
      factor: 1,
      source: "not-checked",
      provisional: null,
    });
    expect(checks.notChecked).toContain("temperature derating");
    expect(checks.warnings).toContain(
      "temperature derating not entered; all checks sized at 1.00",
    );
  });

  it("7. governs the §8.A fictional lead-acid case by daily-depth", () => {
    const checks = sizeRapsChecks(
      leadAcid({
        maxDepthOfDischarge: 0.7,
        dailyDepthOfDischargeLimit: 0.2,
        temperatureDerate: 0.9,
        surgeDemand: { watts: 6000, seconds: 5 },
        leadAcidShortTimeRating: { amps: 200, seconds: 10 },
        leadAcidBlockAh: 400,
        ratedAh100h: 400,
        cycleLife: {
          cycles: 1500,
          rateC: 0.5,
          temperatureC: 25,
          depthOfDischarge: 0.5,
          endOfHealthFraction: 0.8,
        },
        designLifeYears: 10,
      }),
    );
    expect(checks.dailyEnergyWh).toBe(18000);
    expect(checks.energyStorage.requiredAh).toBeCloseTo((18000 * 3) / (48 * 0.7 * 0.9), 9);
    expect(checks.energyStorage.requiredAh.toFixed(3)).toBe("1785.714");
    expect(checks.dailyDepth.requiredAh.toFixed(3)).toBe("2083.333");
    expect(checks.surge?.requiredAh).toBe(400);
    expect(checks.governedBy).toBe("daily-depth");
    expect(checks.ratedAh.toFixed(3)).toBe("2083.333");
  });
});

describe("binding extensions", () => {
  it("A. composes the lithium cold/EOL defaults to 0.80 with the provisional stamps", () => {
    const checks = sizeRapsChecks(lithium({ temperature: 10 }));
    expect(checks.temperature.factor).toBeCloseTo(0.8, 9);
    expect(checks.temperature.source).toBe("default");
    expect(checks.temperature.provisional).toContain("no cold derate applied");
    expect(checks.temperature.provisional).toContain(
      "continuous current rating not entered; 1 C assumed",
    );
  });

  it("B. composes entered cold and EOL factors and marks them entered", () => {
    const checks = sizeRapsChecks(
      lithium({ lithium: { coldCapacityFraction: 0.9, endOfLifeFraction: 0.8 } }),
    );
    expect(checks.temperature.factor).toBeCloseTo(0.72, 9);
    expect(checks.temperature.source).toBe("entered");
  });

  it("C. refuses a temperature above the lithium maximum discharge temperature", () => {
    expect(() => sizeRapsChecks(lithium({ temperature: 60 }))).toThrow(RapsSizingInputError);
    expect(() => sizeRapsChecks(lithium({ temperature: 60 }))).toThrow(
      "Temperature 60 °C is above the maximum discharge temperature 55 °C",
    );
  });

  it("D. marks an entered lithium usableFraction as an entered depth", () => {
    const resolved = resolveAutonomyAndDepth(lithium({ lithium: { usableFraction: 0.7 } }));
    expect(resolved.maxDepthOfDischarge).toEqual({ value: 0.7, source: "entered" });
  });

  it("E. omits the cold provisional stamp for lithium at 20 °C or above", () => {
    const checks = sizeRapsChecks(lithium({ temperature: 25 }));
    expect(checks.temperature.provisional).not.toContain("no cold derate applied");
    expect(checks.temperature.provisional).toBe(
      "continuous current rating not entered; 1 C assumed",
    );
  });
});

describe("negative branches", () => {
  it("F. refuses generator points whose stopSoc is not above startSoc", () => {
    expect(() =>
      resolveAutonomyAndDepth(
        leadAcid({
          daysOfAutonomy: undefined,
          maxDepthOfDischarge: undefined,
          generatorControlPoints: { startSoc: 0.9, stopSoc: 0.4, serviceIntervalDays: 2 },
        }),
      ),
    ).toThrow("generator control points need stopSoc above startSoc");
  });

  it("G. requires daysOfAutonomy or generator control points", () => {
    expect(() => resolveAutonomyAndDepth(lithium({ daysOfAutonomy: undefined }))).toThrow(
      "daysOfAutonomy or generatorControlPoints is required",
    );
  });

  it("H. requires a lead-acid depth when no usableFraction is entered", () => {
    expect(() => resolveAutonomyAndDepth(leadAcid({ maxDepthOfDischarge: undefined }))).toThrow(
      "maxDepthOfDischarge is required for lead-acid",
    );
  });

  it("I. records surge as not checked when no surge demand is supplied", () => {
    const checks = sizeRapsChecks(leadAcid());
    expect(checks.surge).toBeNull();
    expect(checks.notChecked).toContain("surge");
  });

  it("J. reports each missing lead-acid surge input as its own reason", () => {
    const noRating = sizeRapsChecks(leadAcid({ surgeDemand: { watts: 6000, seconds: 5 } }));
    expect(noRating.notChecked).toContain("surge: no lead-acid short-time rating entered");

    const noBlock = sizeRapsChecks(
      leadAcid({
        surgeDemand: { watts: 6000, seconds: 5 },
        leadAcidShortTimeRating: { amps: 200, seconds: 10 },
      }),
    );
    expect(noBlock.notChecked).toContain("surge: no lead-acid block capacity");
  });
});
