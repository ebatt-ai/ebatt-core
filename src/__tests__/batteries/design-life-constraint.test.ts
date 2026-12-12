/**
 * EBATT-526 Sprint 2 — the design-life rules, pure (ADR-0009 §Decision.1).
 * Verdicts go through the real classifier, never hand-crafted objects.
 */
import { describe, it, expect } from "vitest";
import {
  DESIGN_LIFE_PROVENANCES,
  type DesignLifeProvenance,
  type DesignLifeRequirement,
} from "@/lib/batteries/design-life-schemas";
import {
  assessDesignLife,
  type DesignLifeVerdict,
  designLifeExclusionCause,
  designLifeTier,
  formatDesignLifeExclusion,
  formatDesignLifeReasoning,
  summariseDesignLife,
} from "@/lib/batteries/design-life-constraint";

const req = (provenance: DesignLifeProvenance, minimumYears = 20): DesignLifeRequirement => ({ minimumYears, provenance });
const LIVES = [25, 20, 19, null] as const;
const verdicts = (p: DesignLifeProvenance, lives: readonly (number | null)[] = LIVES): DesignLifeVerdict[] => lives.map((l) => assessDesignLife(l, req(p)));
const HARD = "user_confirmed_hard", SOFT = "user_confirmed_soft", TEMPLATE = "template_seeded";

describe("design-life-constraint", () => {
  it.each([[25, "meets"], [20, "meets"], [19, "below"], [null, "unpublished"]] as const)(
    "should classify design life %s against a 20-year minimum as %s", (life, status) => {
      expect(assessDesignLife(life, req(SOFT)).status).toBe(status);
    });

  it.each(DESIGN_LIFE_PROVENANCES)("should derive an exclusion cause only for a hard requirement (%s)", (p) => {
    const expected = p === HARD ? [null, null, "design_life_below_required", "design_life_data_absent"] : [null, null, null, null];
    expect(verdicts(p).map(designLifeExclusionCause)).toEqual(expected);
  });

  it.each(DESIGN_LIFE_PROVENANCES)("should tier down only for a soft target (%s)", (p) => {
    expect(verdicts(p).map(designLifeTier)).toEqual(p === SOFT ? [0, 0, 1, 1] : [0, 0, 0, 0]);
    expect(designLifeTier(null)).toBe(0);
  });

  it("should write the exact reasoning lines", () => {
    expect(formatDesignLifeReasoning(assessDesignLife(25, req(SOFT)))).toBe("Meets your 20-year design-life target (25 years).");
    expect(formatDesignLifeReasoning(assessDesignLife(12, req(SOFT)))).toBe("Does not meet your 20-year design-life target: its design life is 12 years. Ranked after any candidate that meets it.");
    expect(formatDesignLifeReasoning(assessDesignLife(null, req(TEMPLATE)))).toBe("Does not meet the 20-year design-life template default: no design life is published. Not confirmed by you, so ranking is unchanged.");
  });

  it("should write the exact exclusion reasons", () => {
    expect(formatDesignLifeExclusion(assessDesignLife(12, req(HARD)))).toBe("Design life 12 years is below your 20-year design-life requirement.");
    expect(formatDesignLifeExclusion(assessDesignLife(null, req(HARD)))).toBe("No design life is published, so it cannot be shown to meet your 20-year design-life requirement.");
  });

  it("should return undefined, not an empty object, when no requirement is supplied", () => {
    expect(summariseDesignLife(undefined, [])).toBeUndefined();
  });

  it.each([[HARD, "excluded"], [SOFT, "ranked_down"], [TEMPLATE, "informational"]] as const)(
    "should count, echo and derive severity for %s", (p, severity) => {
      const a = summariseDesignLife(req(p), verdicts(p));
      expect(a).toMatchObject({ requirement: req(p), severity, meetsCount: 2, belowCount: 1, unpublishedCount: 1 });
    });

  it("should summarise each provenance with its effect", () => {
    expect(summariseDesignLife(req(HARD), verdicts(HARD))?.summary).toBe("Your 20-year design-life requirement: 2 of 4 candidates meet it (1 below, 1 with no published design life); 2 excluded.");
    expect(summariseDesignLife(req(SOFT), verdicts(SOFT))?.summary.endsWith("; 2 ranked after those that meet it.")).toBe(true);
    expect(summariseDesignLife(req(TEMPLATE), verdicts(TEMPLATE))?.summary.endsWith("; not confirmed by you, so ranking is unchanged.")).toBe(true);
  });

  it("should state an effect that is true of the counts (claim/effect)", () => {
    expect(summariseDesignLife(req(SOFT), verdicts(SOFT, [12, null]))?.summary.endsWith("none meets it, so ranking is unchanged.")).toBe(true);
    expect(summariseDesignLife(req(HARD), verdicts(HARD, [25, 20]))?.summary.endsWith("none excluded.")).toBe(true);
  });

  it("should word the zero-verdict and single-verdict summaries", () => {
    expect(summariseDesignLife(req(HARD), [])?.summary).toBe("Your 20-year design-life requirement was not applied: no candidate reached it.");
    expect(summariseDesignLife(req(HARD), verdicts(HARD, [25]))?.summary).toContain("1 of 1 candidate meets it");
  });
});
