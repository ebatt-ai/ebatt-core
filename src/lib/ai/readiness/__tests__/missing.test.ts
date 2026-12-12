vi.mock("server-only", () => ({}));

import { describe, expect, it, vi } from "vitest";

import { buildProjectRecord } from "@/lib/ai/project-record";
import {
  evaluateReadiness,
  readinessRecord,
  resolveChemistry,
  valueAtPath,
} from "@/lib/ai/readiness/missing";
import type { ProjectContext } from "@/lib/project-context/types";

/** The repository fixture idiom: only the fields a case names, cast once. */
function project(partial: Record<string, unknown>): ProjectContext {
  return {
    id: "p-923",
    stage: 9,
    name: "t",
    application: null,
    loadProfile: { presetId: null, steps: [] },
    standards: [],
    ...partial,
  } as unknown as ProjectContext;
}

const VRLA_MINIMAL = project({ systemVoltageV: 110, chemistryPreference: "VRLA" });

const ONE_STEP = {
  presetId: null,
  steps: [{ durationMinutes: 240, loadKw: 2, label: "x" }],
};

/** Every required sizing entry held, none of the three defaultable values. */
const VRLA_REQUIRED_ONLY = project({
  systemVoltageV: 110,
  chemistryPreference: "VRLA",
  loadProfile: ONE_STEP,
  backupTimeMinutes: 240,
  sizingInputs: { sizingTemperatureC: 15 },
});

const keys = (entries: { key: string }[]): string[] => entries.map((entry) => entry.key);

describe("evaluateReadiness (EBATT-923 Sprint 4)", () => {
  it("should list the missing required and defaultable entries in contract order (case 1)", () => {
    const result = evaluateReadiness(VRLA_MINIMAL);

    expect(result.ready).toBe(false);
    expect(result.method).toBe("ieee485");
    expect(result.chemistry).toBe("VRLA");
    expect(keys(result.missing)).toEqual([
      "loads",
      "autonomyMinutes",
      "temperature",
      "designMargin",
      "agingFactor",
      "endOfDischargeVoltage",
    ]);
  });

  it("should give defaultable entries a default and source and required entries neither (case 2)", () => {
    const result = evaluateReadiness(VRLA_MINIMAL);

    for (const entry of result.missing) {
      if (entry.defaultable) {
        expect(entry.default).not.toBeNull();
        expect(entry.default).not.toBeUndefined();
        expect(entry.defaultSource?.length).toBeGreaterThan(0);
      } else {
        expect(entry.defaultable).toBe(false);
        expect(entry).not.toHaveProperty("default");
        expect(entry).not.toHaveProperty("defaultSource");
      }
    }
    expect(result.missing.some((entry) => entry.defaultable)).toBe(true);
    expect(result.missing.some((entry) => !entry.defaultable)).toBe(true);
  });

  it("should never list an optional entry, even on the minimal project (case 3)", () => {
    const optionalKeys = [
      "equalizeVoltage",
      "minOperatingVoltage",
      "maxChargeVoltage",
      "cableVoltageDrop",
      "batteryId",
      "lithium",
    ];
    const listed = keys(evaluateReadiness(VRLA_MINIMAL).missing);

    for (const key of optionalKeys) expect(listed).not.toContain(key);
  });

  it("should treat a step-less load profile as absent and one step as held (case 4)", () => {
    const stepLess = evaluateReadiness(
      project({ systemVoltageV: 110, chemistryPreference: "VRLA", loadProfile: { presetId: null, steps: [] } }),
    );
    const withStep = evaluateReadiness(
      project({ systemVoltageV: 110, chemistryPreference: "VRLA", loadProfile: ONE_STEP }),
    );

    expect(keys(stepLess.missing)).toContain("loads");
    expect(keys(withStep.missing)).not.toContain("loads");
  });

  it("should satisfy temperature from the range or the sizing basis and read the min pick (case 5)", () => {
    const rangeOnly = project({
      systemVoltageV: 110,
      chemistryPreference: "VRLA",
      temperatureRangeC: { min: 15, max: 30 },
    });
    const both = project({
      systemVoltageV: 110,
      chemistryPreference: "VRLA",
      temperatureRangeC: { min: 15, max: 30 },
      sizingInputs: { sizingTemperatureC: 15 },
    });

    expect(keys(evaluateReadiness(rangeOnly).missing)).not.toContain("temperature");
    expect(keys(evaluateReadiness(both).missing)).not.toContain("temperature");
    expect(
      valueAtPath(readinessRecord(rangeOnly), { field: "temperatureRangeC", pick: "min" }),
    ).toBe(15);
  });

  it("should be ready with only the defaultable offers left (case 6)", () => {
    const result = evaluateReadiness(VRLA_REQUIRED_ONLY);

    expect(result.ready).toBe(true);
    expect(keys(result.missing)).toEqual(["designMargin", "agingFactor", "endOfDischargeVoltage"]);
    for (const entry of result.missing) {
      expect(entry.defaultable).toBe(true);
      expect(entry.default).not.toBeUndefined();
      expect(entry.defaultSource?.length).toBeGreaterThan(0);
    }
  });

  it("should be ready with nothing missing when every value is held (case 7)", () => {
    const result = evaluateReadiness(
      project({
        systemVoltageV: 110,
        chemistryPreference: "VRLA",
        loadProfile: ONE_STEP,
        backupTimeMinutes: 240,
        sizingInputs: {
          sizingTemperatureC: 15,
          designMarginFactor: 1.15,
          agingFactor: 1.25,
          endOfDischargeVpc: 1.85,
        },
      }),
    );

    expect(result.ready).toBe(true);
    expect(result.missing).toEqual([]);
  });

  it("should ask only for the battery type on an unknown chemistry (case 8)", () => {
    const result = evaluateReadiness(
      project({ systemVoltageV: 110, chemistryPreference: "lead acid" }),
    );

    expect(result.ready).toBe(false);
    expect(result.method).toBeNull();
    expect(result.chemistry).toBe("lead acid");
    expect(result.missing).toHaveLength(1);
    expect(result.missing[0].key).toBe("batteryType");
    expect(result.missing[0].defaultable).toBe(false);
    expect(result.missing[0]).not.toHaveProperty("default");
  });

  it("should ask only for the battery type when chemistry is null (case 9)", () => {
    const result = evaluateReadiness(project({ systemVoltageV: 110, chemistryPreference: null }));

    expect(result.method).toBeNull();
    expect(result.chemistry).toBeNull();
    expect(keys(result.missing)).toEqual(["batteryType"]);
    expect(result.missing[0].defaultable).toBe(false);
  });

  it("should map the catalogue, calculator and alias spellings and refuse unknown text (case 10)", () => {
    const cases: [string, { method: "ieee485" | "lfp1"; batteryType: string }][] = [
      ["VRLA", { method: "ieee485", batteryType: "vrla" }],
      ["vrla", { method: "ieee485", batteryType: "vrla" }],
      ["AGM", { method: "ieee485", batteryType: "vrla" }],
      ["gel", { method: "ieee485", batteryType: "vrla" }],
      ["VLA", { method: "ieee485", batteryType: "vla" }],
      ["flooded", { method: "ieee485", batteryType: "vla" }],
      ["NiCd", { method: "ieee485", batteryType: "nicad" }],
      ["ni-cd", { method: "ieee485", batteryType: "nicad" }],
      ["nickel-cadmium", { method: "ieee485", batteryType: "nicad" }],
      ["LiFePO4", { method: "lfp1", batteryType: "lithium" }],
      ["LFP", { method: "lfp1", batteryType: "lithium" }],
      ["li-ion", { method: "lfp1", batteryType: "lithium" }],
      ["liion", { method: "lfp1", batteryType: "lithium" }],
      ["lithium iron phosphate", { method: "lfp1", batteryType: "lithium" }],
    ];

    for (const [raw, expected] of cases) expect(resolveChemistry(raw)).toEqual(expected);
    expect(resolveChemistry("banana")).toBeNull();
    expect(resolveChemistry("lead acid")).toBeNull();
    expect(resolveChemistry("")).toBeNull();
    expect(resolveChemistry(null)).toBeNull();
  });

  it("should resolve NiCd end-of-discharge and ageing defaults (case 11)", () => {
    const result = evaluateReadiness(
      project({ systemVoltageV: 24, chemistryPreference: "NiCd" }),
    );

    expect(result.method).toBe("ieee485");
    expect(result.missing.find((entry) => entry.key === "endOfDischargeVoltage")?.default).toBe(1.0);
    expect(result.missing.find((entry) => entry.key === "agingFactor")?.default).toBe(1.2);
  });

  it("should resolve the LFP-1 contract and its lithium defaults (case 12)", () => {
    const result = evaluateReadiness(
      project({ systemVoltageV: 48, chemistryPreference: "LiFePO4" }),
    );

    expect(result.method).toBe("lfp1");
    const listed = keys(result.missing);
    expect(listed).toContain("lithium.usableFraction");
    expect(listed).not.toContain("agingFactor");
    expect(result.missing.find((entry) => entry.key === "lithium.usableFraction")?.default).toBe(0.95);
    expect(result.missing.find((entry) => entry.key === "endOfDischargeVoltage")?.default).toBe(2.8);
  });

  it("should not mutate the project it evaluates (case 13)", () => {
    const fixture = project({
      systemVoltageV: 110,
      chemistryPreference: "VRLA",
      loadProfile: ONE_STEP,
      backupTimeMinutes: 240,
    });
    const before = JSON.stringify(fixture);

    evaluateReadiness(fixture);

    expect(JSON.stringify(fixture)).toBe(before);
    expect((fixture as unknown as Record<string, unknown>).sizingInputs).toBeUndefined();
  });

  it("should ignore a saved IEEE 485 result in the sizing list (case 14)", () => {
    const withoutResult = evaluateReadiness(VRLA_MINIMAL);
    const withResult = evaluateReadiness(
      project({ systemVoltageV: 110, chemistryPreference: "VRLA", ieee485Result: { requiredAh: 227 } }),
    );

    expect(withResult.missing).toEqual(withoutResult.missing);
  });

  it("should expose the same values view as buildProjectRecord (case 15)", () => {
    const empty = project({
      systemVoltageV: null,
      chemistryPreference: null,
      backupTimeMinutes: null,
      loadProfile: { presetId: null, steps: [] },
    });
    const record = readinessRecord(empty);

    expect(record.values).toEqual(buildProjectRecord(empty).values);
    expect(record.values.systemVoltageV).toBeUndefined();
    expect(record.values.chemistryPreference).toBeUndefined();
    expect(record.values.backupTimeMinutes).toBeUndefined();
    expect(record.values.loadProfile).toBeUndefined();
    expect(record.ieee485RequiredAh).toBeNull();

    const held = project({ systemVoltageV: 110, chemistryPreference: "VRLA", ieee485Result: { requiredAh: 227 } });
    expect(readinessRecord(held).ieee485RequiredAh).toBe(227);
  });
});
