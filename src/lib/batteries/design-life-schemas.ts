/**
 * Design life as a user-confirmed constraint — the contract (EBATT-526;
 * ADR-0009 §Decision.1 and both guards).
 *
 * Its own module because `selection-schemas.ts` is 465 lines against the
 * 300-line ceiling (`.claude/rules/quality-gates.md`). Imports only zod, so
 * `selection-schemas.ts` imports it without a cycle and client components can
 * import its types without pulling in any battery module.
 */
import { z } from "zod";

/**
 * Where a design-life minimum came from. PROVENANCE DECIDES SEVERITY (ADR-0009,
 * second guard): a caller states the provenance, never the severity, so no caller
 * can ask for "exclude" on a value nobody confirmed.
 */
export const DESIGN_LIFE_PROVENANCES = [
  "template_seeded",
  "user_confirmed_soft",
  "user_confirmed_hard",
] as const;
export type DesignLifeProvenance = (typeof DESIGN_LIFE_PROVENANCES)[number];

export const DESIGN_LIFE_SEVERITIES = ["informational", "ranked_down", "excluded"] as const;
export type DesignLifeSeverity = (typeof DESIGN_LIFE_SEVERITIES)[number];

/** ADR-0009 §Decision as a table. Total over provenance; the ONLY place severity is decided. */
export const DESIGN_LIFE_SEVERITY: Readonly<Record<DesignLifeProvenance, DesignLifeSeverity>> = {
  template_seeded: "informational",
  user_confirmed_soft: "ranked_down",
  user_confirmed_hard: "excluded",
};

/**
 * Input sanity bound, not policy: above every chemistry's plausible life (35 y,
 * `DESIGN_LIFE_RANGES`, `src/lib/validation/rules/battery-rules.ts:38-41`), so it
 * never rejects a real requirement. Restated rather than imported: this module is
 * reachable from client components and must not pull in the validation rules.
 */
export const MAX_DESIGN_LIFE_REQUIREMENT_YEARS = 50;

/**
 * A design-life minimum. Deliberately NOT a field of `selectionInputSchema`, the
 * shape model-callable tools fill (`battery-tools.ts:532` spreads its params into
 * it). The requirement reaches the engine only as `selectBatteries`' options
 * argument, which only the two API routes pass (ADR-0009, first guard).
 * Integer years, like `design_life_years` (`batteries/schemas.ts:72`).
 */
export const designLifeRequirementSchema = z.object({
  minimumYears: z.number().int().positive().max(MAX_DESIGN_LIFE_REQUIREMENT_YEARS),
  provenance: z.enum(DESIGN_LIFE_PROVENANCES),
});
export type DesignLifeRequirement = z.infer<typeof designLifeRequirementSchema>;

/**
 * What a requirement did to one request. On a result iff a requirement was
 * supplied — without one the result is key-for-key the pre-EBATT-526 result
 * (plan P07 relies on it). Counts cover the candidates the requirement was tested
 * against (those that passed every other gate), exact and never truncated.
 */
export const designLifeAssessmentSchema = z.object({
  requirement: designLifeRequirementSchema,
  /** Derived from `requirement.provenance` via `DESIGN_LIFE_SEVERITY`. */
  severity: z.enum(DESIGN_LIFE_SEVERITIES),
  meetsCount: z.number().int().min(0),
  belowCount: z.number().int().min(0),
  unpublishedCount: z.number().int().min(0),
  /** User-facing prose, rendered verbatim (EBATT-423 §3.4 convention). */
  summary: z.string(),
});
export type DesignLifeAssessment = z.infer<typeof designLifeAssessmentSchema>;
