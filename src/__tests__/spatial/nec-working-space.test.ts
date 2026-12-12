/**
 * EBATT-811 Sprint 1 — the cited NEC 2023 Table 110.26(A)(1) 3 × 3 working-space grid, the
 * Condition type, the nullable above-1000 V lookup (operator amendment A2) and the additive
 * NEC480ValidationResult contract.
 *
 * Expected depths are read from the table's own cells, which were checked against Mike Holt,
 * "Changes to the NEC 2023", pp. 38-39 (secondary source; NFPA 70-2023 not consulted). The
 * arithmetic is the repo's exact feet conversions (3 ft = 0.914, 3.5 ft = 1.067, 4 ft = 1.219,
 * 5 ft = 1.524). Do not re-pin a value to observed output.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_NEC_CONDITION,
  NEC_480,
  NEC_110_26_A1,
  NEC_WORKING_SPACE_MAX_V,
  getNec480WorkingSpace,
  isAboveNecWorkingSpaceScope,
  type NecCondition,
} from "@/lib/spatial/constants";
import { validateClearances } from "@/lib/spatial/clearance-validator";
import type { ClearanceValidationInput } from "@/lib/spatial/schemas";

const CONDITIONS: NecCondition[] = [1, 2, 3];

/** The §2 row each voltage falls in, in the spec's own band names. */
const BAND_OF = (v: number): keyof typeof NEC_110_26_A1 => (v <= 150
  ? "BAND_0_150"
  : v <= 600 ? "BAND_151_600" : "BAND_601_1000");

describe("NEC 2023 Table 110.26(A)(1) working space", () => {
  it.each([0, 150, 151, 600, 601, 1000])("should return the table cell at %i V for every Condition", (v) => {
    for (const c of CONDITIONS) {
      expect(getNec480WorkingSpace(v, c)).toBe(NEC_110_26_A1[BAND_OF(v)][c]);
    }
  });

  it("should pin the 3 × 3 cells against the spec's feet conversions", () => {
    expect(NEC_110_26_A1).toEqual({
      BAND_0_150: { 1: 0.914, 2: 0.914, 3: 0.914 },
      BAND_151_600: { 1: 0.914, 2: 1.067, 3: 1.219 },
      BAND_601_1000: { 1: 0.914, 2: 1.219, 3: 1.524 },
    });
  });

  it("should treat 1000 V as in scope and 1001 V as out of scope for every Condition (A2)", () => {
    for (const c of CONDITIONS) {
      expect(getNec480WorkingSpace(1000, c)).toBe(NEC_110_26_A1.BAND_601_1000[c]);
      expect(getNec480WorkingSpace(1001, c)).toBeNull();
    }
    expect(NEC_WORKING_SPACE_MAX_V).toBe(1000);
    expect(isAboveNecWorkingSpaceScope(1000)).toBe(false);
    expect(isAboveNecWorkingSpaceScope(1001)).toBe(true);
  });

  it("should default to Condition 3", () => {
    expect(DEFAULT_NEC_CONDITION).toBe(3);
    for (const v of [0, 150, 151, 600, 601, 1000]) {
      expect(getNec480WorkingSpace(v)).toBe(getNec480WorkingSpace(v, 3));
    }
  });

  it("should no longer expose the old single-depth band table", () => {
    expect(Object.keys(NEC_480)).toEqual(["VENTILATION_CLEARANCE"]);
  });
});

describe("NEC480ValidationResult contract", () => {
  const raw = readFileSync(join(process.cwd(), "schema/definitions.json"), "utf-8");
  const generatedTypes = readFileSync(join(process.cwd(), "generated/types.ts"), "utf-8");
  interface PropDef { type?: string; enum?: unknown[]; description?: string }
  interface ObjectDef {
    properties?: Record<string, PropDef>;
    required?: string[];
    additionalProperties?: unknown;
  }
  const def = (JSON.parse(raw) as { $defs: Record<string, ObjectDef> }).$defs.NEC480ValidationResult;
  const interfaceBody = /export interface NEC480ValidationResult \{([\s\S]*?)\n\}/.exec(generatedTypes)?.[1] ?? "";

  it("should declare the three additive fields in the schema and generated/types.ts", () => {
    for (const key of ["condition", "voltageBasisNote", "aboveWorkingSpaceScope"]) {
      expect(def.properties?.[key], `schema is missing ${key}`).toBeDefined();
      expect(interfaceBody, `generated/types.ts is missing ${key}`).toMatch(new RegExp(`\\b${key}\\??:`));
    }
    expect(def.properties?.condition).toMatchObject({ type: "integer", enum: [1, 2, 3] });
    expect(def.properties?.voltageBasisNote?.type).toBe("string");
    expect(def.properties?.aboveWorkingSpaceScope?.type).toBe("boolean");
  });

  it("should no longer require requiredMaintenanceAccess in either contract (A2)", () => {
    expect(def.required).not.toContain("requiredMaintenanceAccess");
    expect(interfaceBody).toMatch(/requiredMaintenanceAccess\?: number/);
    expect(def.additionalProperties).toBe(false);
  });
});

describe("validateClearances above the 1000 V scope (A2)", () => {
  const input: ClearanceValidationInput = {
    room: { length: 10, width: 8, height: 3, doors: [], obstacles: [] },
    placements: [{ x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5, label: "Rack A" }],
    systemVoltage: 1200,
  };
  const result = validateClearances(input);

  it("should report the flag and no NEC depth", () => {
    expect("requiredMaintenanceAccess" in result.nec480).toBe(false);
    expect(result.nec480.aboveWorkingSpaceScope).toBe(true);
    expect(result.nec480.condition).toBe(3);
    expect(result.nec480.isCompliant).toBe(false);
    expect(result.nec480.violationCount).toBe(0);
    expect(result.nec480.compliancePercentage).toBe(0);
    expect(result.nec480.complianceScore).toBe(0);
  });

  it("should say the deeper table is not modelled and that the spacing is a placeholder", () => {
    expect(result.nec480.voltageBasisNote).toContain("voltage to ground");
    expect(result.nec480.voltageBasisNote).toContain("not modelled");
    expect(result.nec480.voltageBasisNote).toContain("placeholder spacing, not as an NEC requirement");
    expect(result.nec480.voltageBasisNote).toContain("Nominal system voltage 1200 V");
  });

  it("should produce no NEC-480 working-space violation above 1000 V", () => {
    expect(result.violations.some((v) => v.standard === "NEC-480" && v.type === "working_space")).toBe(false);
    expect(result.violations.some((v) => v.suggestion.includes("110.26(A)(1)"))).toBe(false);
  });
});
