/**
 * What Stage 1 matching applied, and the summary line printed under a match list (EBATT-773, OD-4).
 *
 * Vendor type and delivery region include or exclude a vendor; only chemistry, system voltage and
 * minimum capacity rank vendors against the request. When none of the three applies,
 * matchManufacturersForQuote returns relevanceScore null and the summary names what was applied.
 */
import type { MatchCriteria } from "./matching";

export type MatchCriterion =
  | "vendorType"
  | "chemistry"
  | "systemVoltage"
  | "minCapacityAh"
  | "deliveryRegion";

/** The criteria that rank vendors. With none applied, no percentage is reported. */
export const RANKING_CRITERIA: readonly MatchCriterion[] = ["chemistry", "systemVoltage", "minCapacityAh"];

/** OD-4 second sentence: what the buyer can add to get a ranking. */
export const RANK_HINT = "Add chemistry, voltage or capacity to rank vendors.";

/** The criteria matchManufacturersForQuote evaluates, each under the same condition its filter uses. */
export function appliedCriteria(criteria: MatchCriteria): MatchCriterion[] {
  const applied: MatchCriterion[] = [];
  if (criteria.vendorTypes && criteria.vendorTypes.length > 0) applied.push("vendorType");
  if (criteria.chemistry) applied.push("chemistry");
  if (criteria.systemVoltage) applied.push("systemVoltage");
  if (criteria.minCapacityAh != null) applied.push("minCapacityAh");
  if (criteria.deliveryRegion) applied.push("deliveryRegion");
  return applied;
}

/** True when at least one ranking criterion was applied. */
export function isRanked(applied: readonly MatchCriterion[]): boolean {
  return applied.some((c) => RANKING_CRITERIA.includes(c));
}

/** OD-4 line, naming exactly the include/exclude criteria that ran. */
function unrankedSummary(applied: readonly MatchCriterion[]): string {
  const parts: string[] = [];
  if (applied.includes("vendorType")) parts.push("vendor type");
  if (applied.includes("deliveryRegion")) parts.push("delivery region");
  if (parts.length === 0) return `No matching criteria applied. ${RANK_HINT}`;
  return `Matched on ${parts.join(" and ")} only. ${RANK_HINT}`;
}

/** Human-readable summary of the applied criteria (moved from matching.ts; ranked text unchanged). */
export function buildFiltersSummary(criteria: MatchCriteria, applied: readonly MatchCriterion[]): string {
  if (!isRanked(applied)) return unrankedSummary(applied);
  const parts: string[] = [];
  if (criteria.chemistry) parts.push(`chemistry=${criteria.chemistry}`);
  if (criteria.systemVoltage) parts.push(`voltage=${criteria.systemVoltage}V`);
  if (criteria.minCapacityAh) parts.push(`capacity≥${criteria.minCapacityAh}Ah`);
  if (criteria.deliveryRegion) parts.push(`region=${criteria.deliveryRegion}`);
  if (criteria.quantity) parts.push(`qty=${criteria.quantity}`);
  return `Filtered by: ${parts.join(", ")}`;
}
