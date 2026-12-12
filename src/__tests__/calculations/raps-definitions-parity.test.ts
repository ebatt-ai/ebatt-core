/**
 * EBATT-941 Sprint 5 (spec §5 case 7): schema/definitions.json mirrors the
 * CYC-1 request and result. Reads the file with readFileSync + JSON.parse for
 * the same reason the lithium parity test does: JSON.parse silently collapses
 * duplicate keys, so the name-once check also counts the key lines in the raw
 * text. `rapsInputObject` is read (not `rapsInputSchema`) because the
 * `.superRefine` wrapper has no `.shape`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rapsInputObject } from "@/lib/calculations/shared/raps-schema";
import { RAPS_METHOD_VERSION, RAPS_STANDARD } from "@/lib/calculations/shared/raps-types";

interface Definition {
  type?: string;
  const?: string;
  additionalProperties?: boolean;
  properties?: Record<string, { type?: string | string[] }>;
  required?: string[];
}

interface DefinitionsShape {
  $defs: Record<string, Definition>;
}

const raw = readFileSync(join(process.cwd(), "schema/definitions.json"), "utf-8");
const doc = JSON.parse(raw) as DefinitionsShape;
const defs = doc.$defs;

const REQUEST_KEYS = [
  "chemistry",
  "systemVoltage",
  "temperature",
  "dailyLoad",
  "daysOfAutonomy",
  "generatorControlPoints",
  "maxDepthOfDischarge",
  "dailyDepthOfDischargeLimit",
  "designMargin",
  "temperatureDerate",
  "surgeDemand",
  "batteryId",
  "ratedAh100h",
  "leadAcidShortTimeRating",
  "lithium",
  "cycleLife",
  "designLifeYears",
];

const REQUIRED_KEYS = [
  "chemistry",
  "systemVoltage",
  "temperature",
  "dailyLoad",
  "dailyDepthOfDischargeLimit",
];

const RESULT_KEYS = [
  "methodVersion",
  "standard",
  "chemistry",
  "systemVoltage",
  "temperatureC",
  "dailyEnergyWh",
  "daysOfAutonomy",
  "generatorControlPoints",
  "factors",
  "checks",
  "cycleLife",
  "governedBy",
  "ratedAh",
  "ratedAhOneDecimal",
  "installedAh",
  "headlineAh",
  "parallelStrings",
  "warnings",
  "notChecked",
  "provisional",
  "working",
];

describe("raps definitions parity (EBATT-941 Sprint 5)", () => {
  it("should declare each definition exactly once in the raw text", () => {
    for (const name of ["RapsSizingRequest", "RapsSizingResult"]) {
      const occurrences = raw.match(new RegExp(`^\\s*"${name}"\\s*:`, "gm")) ?? [];
      expect(occurrences, `${name} key lines`).toHaveLength(1);
    }
  });

  it("should mirror rapsInputObject's 17 request keys and its five required keys", () => {
    const request = defs.RapsSizingRequest;
    expect(request?.type).toBe("object");
    expect(request?.additionalProperties).toBe(false);
    expect(Object.keys(rapsInputObject.shape).sort()).toEqual([...REQUEST_KEYS].sort());
    expect(Object.keys(request?.properties ?? {}).sort()).toEqual([...REQUEST_KEYS].sort());
    expect([...(request?.required ?? [])].sort()).toEqual([...REQUIRED_KEYS].sort());
  });

  it("should declare the 21 result keys with the method and standard constants", () => {
    const result = defs.RapsSizingResult;
    expect(result?.type).toBe("object");
    expect(Object.keys(result?.properties ?? {}).sort()).toEqual([...RESULT_KEYS].sort());
    expect([...(result?.required ?? [])].sort()).toEqual([...RESULT_KEYS].sort());
    expect(result?.properties?.methodVersion).toMatchObject({ const: "CYC-1" });
    expect(result?.properties?.standard).toMatchObject({ const: "AS/NZS 4509.2:2010" });
  });

  it("should declare working as an object and the nullable result fields as nullable", () => {
    const result = defs.RapsSizingResult;
    expect(result?.properties?.working).toMatchObject({ type: "object" });
    expect(result?.properties?.provisional).toMatchObject({ type: ["string", "null"] });
    expect(result?.properties?.parallelStrings).toMatchObject({ type: ["integer", "null"] });
  });

  it("should agree with the exported method version and standard", () => {
    expect(RAPS_METHOD_VERSION).toBe("CYC-1");
    expect(RAPS_STANDARD).toBe("AS/NZS 4509.2:2010");
  });
});
