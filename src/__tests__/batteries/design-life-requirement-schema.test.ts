/**
 * EBATT-526 Sprint 1 — the design-life contract (ADR-0009 §Decision.1 and both
 * guards). Schema-only: nothing emits these shapes until Sprint 3.
 */
import { describe, it, expect } from "vitest";
import {
  DESIGN_LIFE_PROVENANCES,
  DESIGN_LIFE_SEVERITY,
  MAX_DESIGN_LIFE_REQUIREMENT_YEARS,
  designLifeAssessmentSchema,
  designLifeRequirementSchema,
  type DesignLifeAssessment,
} from "@/lib/batteries/design-life-schemas";
import {
  excludedCandidateSchema,
  selectionInputSchema,
  selectionResultSchema,
  type SelectionResult,
} from "@/lib/batteries/selection-schemas";

const VALID_INPUT = {
  requiredCapacityAh: 100,
  systemVoltage: 48,
  chemistry: "NiCd",
  dischargeTimeMinutes: 60,
} as const;

function assessment(): DesignLifeAssessment {
  return {
    requirement: { minimumYears: 20, provenance: "user_confirmed_hard" },
    severity: "excluded",
    meetsCount: 2,
    belowCount: 1,
    unpublishedCount: 1,
    summary: "2 meet your 20-year design-life requirement, 1 excluded.",
  };
}

function baseResult(): SelectionResult {
  return {
    recommendation: null,
    alternatives: [],
    excluded: [],
    metadata: {
      criteriaUsed: { ...VALID_INPUT, maxResults: 5 },
      candidatesEvaluated: 0,
      candidatesFiltered: 0,
      processingTimeMs: 0,
      voltageConfigurationsConsidered: [],
    },
  };
}

describe("EBATT-526 Sprint 1 — design-life requirement contract", () => {
  it.each(DESIGN_LIFE_PROVENANCES)("should accept minimumYears 20 with provenance %s unchanged", (provenance) => {
    const input = { minimumYears: 20, provenance };
    expect(designLifeRequirementSchema.parse(input)).toEqual(input);
  });

  it.each<[string, unknown]>([
    ["provenance model_inferred", { minimumYears: 20, provenance: "model_inferred" }],
    ["minimumYears 0", { minimumYears: 0, provenance: "user_confirmed_hard" }],
    ["minimumYears -1", { minimumYears: -1, provenance: "user_confirmed_hard" }],
    ["minimumYears 12.5", { minimumYears: 12.5, provenance: "user_confirmed_hard" }],
    ["minimumYears above the bound", { minimumYears: MAX_DESIGN_LIFE_REQUIREMENT_YEARS + 1, provenance: "user_confirmed_hard" }],
  ])("should reject a requirement with %s", (_label, input) => {
    expect(designLifeRequirementSchema.safeParse(input).success).toBe(false);
  });

  it("should strip a caller-supplied severity, since severity is derived from provenance", () => {
    const parsed = designLifeRequirementSchema.parse({
      minimumYears: 20,
      provenance: "template_seeded",
      severity: "excluded",
    });
    expect(parsed).toEqual({ minimumYears: 20, provenance: "template_seeded" });
  });

  it("should map each provenance to its ADR-0009 severity, totally", () => {
    expect(DESIGN_LIFE_SEVERITY).toEqual({
      template_seeded: "informational",
      user_confirmed_soft: "ranked_down",
      user_confirmed_hard: "excluded",
    });
    expect(Object.keys(DESIGN_LIFE_SEVERITY)).toEqual([...DESIGN_LIFE_PROVENANCES]);
  });

  it("should keep design life off selectionInputSchema (D1 channel pin; ADR-0009's guard is design-life-not-model-callable.test.ts)", () => {
    const designLifeKeys = Object.keys(selectionInputSchema.shape).filter((k) => /design[_-]?life/i.test(k));
    expect(designLifeKeys).toEqual([]);
    const parsed = selectionInputSchema.parse({
      ...VALID_INPUT,
      designLifeRequirement: { minimumYears: 20, provenance: "user_confirmed_hard" },
    });
    expect(parsed).not.toHaveProperty("designLifeRequirement");
  });

  it("should parse a well-formed assessment and reject a negative belowCount", () => {
    expect(designLifeAssessmentSchema.parse(assessment())).toEqual(assessment());
    expect(designLifeAssessmentSchema.safeParse({ ...assessment(), belowCount: -1 }).success).toBe(false);
  });

  it("should parse a result without designLifeAssessment (legacy D1 rows) and one with it", () => {
    const without = selectionResultSchema.parse(baseResult());
    expect(without).not.toHaveProperty("designLifeAssessment");
    const withKey = selectionResultSchema.parse({ ...baseResult(), designLifeAssessment: assessment() });
    expect(withKey.designLifeAssessment).toEqual(assessment());
  });

  it.each(["design_life_below_required", "design_life_data_absent"] as const)(
    "should accept an excluded candidate with cause %s and no basis",
    (cause) => {
      const candidate = {
        batteryId: 1,
        manufacturer: "EBATT522",
        modelName: "SHORT-12Y",
        cause,
        reason: "Design life 12 years is below your 20-year design-life requirement.",
      };
      expect(excludedCandidateSchema.safeParse(candidate).success).toBe(true);
    },
  );
});
