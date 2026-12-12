/**
 * Design life as a user-confirmed constraint — the rules (EBATT-526; ADR-0009
 * §Decision.1). Pure: no D1, no scoring, no I/O.
 *
 * `selectBatteries` applies these in step 5b, AFTER every score exists: a
 * requirement can move a candidate out of the ranked list or down it, never
 * change a score (A6 — normalisation runs over the full scored set).
 */
import { DESIGN_LIFE_SEVERITY } from "./design-life-schemas";
import type {
  DesignLifeAssessment,
  DesignLifeRequirement,
  DesignLifeSeverity,
} from "./design-life-schemas";
import type { ExclusionCause } from "./selection-schemas";

export type DesignLifeStatus = "meets" | "below" | "unpublished";

/** One candidate measured against one requirement. */
export interface DesignLifeVerdict {
  status: DesignLifeStatus;
  severity: DesignLifeSeverity;
  minimumYears: number;
  designLifeYears: number | null;
}

/** `>=`: a battery whose design life equals the minimum meets it. */
export function assessDesignLife(
  designLifeYears: number | null,
  requirement: DesignLifeRequirement,
): DesignLifeVerdict {
  let status: DesignLifeStatus = "meets";
  if (designLifeYears === null) status = "unpublished";
  else if (designLifeYears < requirement.minimumYears) status = "below";
  return {
    status,
    severity: DESIGN_LIFE_SEVERITY[requirement.provenance],
    minimumYears: requirement.minimumYears,
    designLifeYears,
  };
}

/** The cause to exclude on, or null. ONLY a user-confirmed hard requirement excludes. */
export function designLifeExclusionCause(v: DesignLifeVerdict): ExclusionCause | null {
  if (v.severity !== "excluded" || v.status === "meets") return null;
  return v.status === "below" ? "design_life_below_required" : "design_life_data_absent";
}

/**
 * Comparator tier; 0 sorts first. ONLY a user-confirmed soft target yields 1, and
 * only for a candidate not shown to meet it. The rank-down lives in the sort,
 * never in `score`: `scoreSchema` caps every term at 100 (ADR-0009 §Alternatives).
 */
export function designLifeTier(v: DesignLifeVerdict | null): 0 | 1 {
  return v !== null && v.severity === "ranked_down" && v.status !== "meets" ? 1 : 0;
}

const NOUN: Readonly<Record<DesignLifeSeverity, string>> = {
  informational: "template default",
  ranked_down: "target",
  excluded: "requirement",
};

/** "your 20-year design-life requirement" / "the 20-year design-life template default". */
function requirementPhrase(minimumYears: number, severity: DesignLifeSeverity): string {
  const owner = severity === "informational" ? "the" : "your";
  return `${owner} ${minimumYears}-year design-life ${NOUN[severity]}`;
}

function lifePhrase(v: DesignLifeVerdict): string {
  return v.designLifeYears === null
    ? "no design life is published"
    : `its design life is ${v.designLifeYears} years`;
}

/** `excluded[].reason` for a hard-requirement exclusion. */
export function formatDesignLifeExclusion(v: DesignLifeVerdict): string {
  const req = requirementPhrase(v.minimumYears, v.severity);
  return v.status === "below"
    ? `Design life ${v.designLifeYears} years is below ${req}.`
    : `No design life is published, so it cannot be shown to meet ${req}.`;
}

/** The reasoning line every RANKED candidate carries when a requirement is present. */
export function formatDesignLifeReasoning(v: DesignLifeVerdict): string {
  const req = requirementPhrase(v.minimumYears, v.severity);
  if (v.status === "meets") return `Meets ${req} (${v.designLifeYears} years).`;
  switch (v.severity) {
    case "ranked_down":
      return `Does not meet ${req}: ${lifePhrase(v)}. Ranked after any candidate that meets it.`;
    case "informational":
      return `Does not meet ${req}: ${lifePhrase(v)}. Not confirmed by you, so ranking is unchanged.`;
    case "excluded":
      // Unreachable from selectBatteries: step 5b excludes these before ranking.
      return formatDesignLifeExclusion(v);
  }
}

/** What the requirement DID. Each clause is true of the counts it is given. */
function effectClause(severity: DesignLifeSeverity, meets: number, short: number): string {
  if (severity === "informational") return "not confirmed by you, so ranking is unchanged";
  if (short === 0) return severity === "excluded" ? "none excluded" : "none ranked down";
  if (severity === "excluded") return `${short} excluded`;
  return meets === 0
    ? "none meets it, so ranking is unchanged"
    : `${short} ranked after those that meet it`;
}

/**
 * The result's `designLifeAssessment`, or `undefined` when no requirement was
 * supplied — the key is then ABSENT, which is the neutrality guarantee.
 * `verdicts` holds exactly the candidates that reached the design-life test.
 */
export function summariseDesignLife(
  requirement: DesignLifeRequirement | undefined,
  verdicts: readonly DesignLifeVerdict[],
): DesignLifeAssessment | undefined {
  if (!requirement) return undefined;
  const severity = DESIGN_LIFE_SEVERITY[requirement.provenance];
  const count = (s: DesignLifeStatus): number => verdicts.filter((v) => v.status === s).length;
  const meetsCount = count("meets");
  const belowCount = count("below");
  const unpublishedCount = count("unpublished");
  const req = requirementPhrase(requirement.minimumYears, severity);
  const head = req.charAt(0).toUpperCase() + req.slice(1);
  const noun = verdicts.length === 1 ? "candidate meets" : "candidates meet";
  const summary = verdicts.length === 0
    ? `${head} was not applied: no candidate reached it.`
    : `${head}: ${meetsCount} of ${verdicts.length} ${noun} it ` +
      `(${belowCount} below, ${unpublishedCount} with no published design life); ` +
      `${effectClause(severity, meetsCount, belowCount + unpublishedCount)}.`;
  return { requirement, severity, meetsCount, belowCount, unpublishedCount, summary };
}
