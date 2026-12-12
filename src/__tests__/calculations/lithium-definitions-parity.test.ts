/**
 * EBATT-912 Sprint 4: schema/definitions.json declares the two additive lithium
 * definitions (spec §5 Sprint 4 case 9). Reads the file with readFileSync +
 * JSON.parse for the same reason the quote-parity tests do: JSON.parse silently
 * collapses duplicate keys, so the name-once check also counts the key lines in
 * the raw text.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lithiumInputSchema } from "@/lib/calculations/shared/lithium-schema";

interface DefinitionsShape {
  $defs: Record<
    string,
    {
      type?: string;
      const?: string;
      additionalProperties?: boolean;
      properties?: Record<string, unknown>;
    }
  >;
}

const raw = readFileSync(join(process.cwd(), "schema/definitions.json"), "utf-8");
const doc = JSON.parse(raw) as DefinitionsShape;
const defs = doc.$defs;

const REQUEST_KEYS = [
  "cellsInSeries",
  "usableFraction",
  "coldCapacityFraction",
  "endOfLifeFraction",
  "continuousC",
  "shortTimeTiers",
  "recoverySeconds",
  "lowChargeContinuousC",
  "rackAh",
  "minDischargeTemperature",
  "manufacturer",
  "model",
  "datasheetRevision",
  "currentRatingByTemperature",
  "startingCharge",
  "maxDischargeTemperature",
  "cellChemistry",
  "floatVoltage",
  "cellChargeMaxV",
  "cellCutoffV",
  "cellFloatMinV",
  "cellFloatMaxV",
  "rechargeTimeHours",
  "chargeCurrentLimitA",
  "chargeTemperatureMinC",
  "chargeTemperatureMaxC",
  "chargeEfficiencyFactor",
];

const BLOCK_KEYS = [
  "methodVersion",
  "cellsInSeries",
  "systemVoltage",
  "totalAhRemoved",
  "factors",
  "ampereHours",
  "current",
  "lowCharge",
  "racks",
  "governedBy",
  "ratedAh",
  "ratedAhOneDecimal",
  "headlineAh",
  "steps",
  "warnings",
  "provisional",
  "working",
  "ampereHourVoltage",
  "currentCheckVoltage",
  "voltageNote",
  "currentSteps",
  "minDischargeTemperature",
  "manufacturer",
  "model",
  "datasheetRevision",
  "stringDesign",
  "recharge",
  "currentMap",
];

describe("lithium definitions parity (EBATT-912 Sprint 4)", () => {
  it("should declare each definition exactly once in the raw text", () => {
    for (const name of ["LithiumSizingRequest", "IEEE485LithiumSizing"]) {
      const occurrences = raw.match(new RegExp(`^\\s*"${name}"\\s*:`, "gm")) ?? [];
      expect(occurrences, `${name} key lines`).toHaveLength(1);
    }
  });

  it("should mirror lithiumInputSchema's 27 request keys, all optional", () => {
    const request = defs.LithiumSizingRequest;
    expect(request?.type).toBe("object");
    expect(request?.additionalProperties).toBe(false);
    expect(Object.keys(lithiumInputSchema.shape).sort()).toEqual([...REQUEST_KEYS].sort());
    expect(Object.keys(request?.properties ?? {}).sort()).toEqual([...REQUEST_KEYS].sort());
  });

  it("should declare the 28 top-level block keys", () => {
    const block = defs.IEEE485LithiumSizing;
    expect(block?.type).toBe("object");
    expect(Object.keys(block?.properties ?? {}).sort()).toEqual([...BLOCK_KEYS].sort());
    expect(block?.properties?.methodVersion).toMatchObject({ const: "LFP-2" });
  });

  it("should declare the top-level type of the object and nullable block properties", () => {
    const block = defs.IEEE485LithiumSizing;
    // Key-name parity alone let `working` (an object) and `provisional`
    // (string | null) pass while declared as array and string (Sprint 4 review).
    expect(block?.properties?.working).toMatchObject({ type: "object" });
    expect(block?.properties?.provisional).toMatchObject({ type: ["string", "null"] });
  });
});
