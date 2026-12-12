/**
 * EBATT-686 §4.2: OD-33 design → standard-system matching contracts.
 *
 * Client-safe: a type-only import plus one frozen constant. `schema/config.json`
 * `$defs.standardSystemMatching` is the documented source of truth; the constant
 * below mirrors it so the Worker never imports the 159 KB config document (the
 * `src/lib/credits/seeding-config.ts` pattern). match-types.test.ts fails if the
 * two disagree, so an edit to either side lands in the same commit.
 *
 * EBATT-729 adds the DV-3 rating-basis vocabulary and the need's basis; still
 * client-safe, still a type-only import plus frozen constants.
 */
import type { DcRatingBasis, DcSystemReviewStatus } from "@/lib/dc-systems/types";

/** OD-33 (06-OWNER-DECISIONS.md:48). Mirrors schema/config.json $defs.standardSystemMatching. */
export const STANDARD_SYSTEM_MATCH_VALUES = Object.freeze({
  upperTolerance: 1.25,
  maxMatches: 5,
} as const);

export type MatchRequirementSource = "dcsc" | "ieee485";

/** EBATT-729 (DV-3): how a candidate's rating basis compares with the need's. */
export const BASIS_MATCHES = ["same_basis", "different_basis", "not_stated"] as const;
export type BasisMatch = (typeof BASIS_MATCHES)[number];

export interface MatchRequirement {
  source: MatchRequirementSource;
  nominalBatteryVoltage: number;
  optimumBatteryCapacityAh: number;
  /** null when the source holds no charger rating (IEEE 485): the charger bound is not applied. */
  optimumChargerContinuousRatingA: number | null;
  upperTolerance: number;
  /** EBATT-729: see NeedRatingBasis (basis-match.ts). Always null for source "dcsc". */
  ratingBasis: DcRatingBasis | null;
  capacityComputedAtEndVoltage: boolean | null;
  anyPeriodAtEndVoltage: boolean | null;
}

export interface MatchPrice {
  amount: number;
  currency: string;
}

/**
 * The project's current DC pick (dcSystemResult.cheapest ?? smallest), reduced to what
 * differences, the price comparator and the origin exclusion need.
 */
export interface MatchDesignPick {
  /**
   * A1: the pick's dc_systems id — the current design is not a replacement for itself, so
   * matchStandardSystems excludes it as well as ctx.originId. Null when a payload predates it.
   */
  systemId: number | null;
  price: MatchPrice | null;
  chargerEnclosureMm: string;
  batteryEnclosureMm: string;
  publisherName: string | null;
  /** A2: OD-15 applied to the comparator (runStandardSystemMatch, Sprint 3). */
  publisherOrgId: string | null;
  dataVintage: string | null;
}

export type MatchDifferenceField =
  | "batteryCapacityAh"
  | "chargerAmps"
  | "chargerEnclosureMm"
  | "batteryEnclosureMm"
  | "publisher";

export interface MatchDifference {
  field: MatchDifferenceField;
  /** The requirement (Ah, A) or the current pick's value; null when the pick has none. */
  project: number | string | null;
  match: number | string;
}

export interface PriceComparison {
  currency: string;
  projectPrice: number;
  matchPrice: number;
  lower: boolean;
}

export interface StandardSystemMatch {
  standardSystemId: number;
  version: number;
  publisherOrgId: string;
  publisherName: string;
  brandName: string | null;
  vendorDescription: string;
  batteryVoltage: number;
  batteryCapacityAmpHours: number;
  chargerAmps: number;
  reviewStatus: DcSystemReviewStatus;
  dataVintage: string;
  /** null when withheld (OD-15) or not positive. */
  price: MatchPrice | null;
  /** null when the project has no room footprint (§2.5). */
  enclosureFit: boolean | null;
  differences: MatchDifference[];
  /** Present only when both prices exist in one currency (§2.3). */
  priceComparison?: PriceComparison;
  /** EBATT-729 (DV-3). */
  basisMatch: BasisMatch;
  /** The row's own basis (ratingBasisOf); null when not fully stated. */
  ratingBasis: DcRatingBasis | null;
}

/** The matcher's lists. DV-3: same_basis matches and the rows with no common basis. */
export interface MatchListing {
  /** same_basis rows only, counted before the maxMatches cap. */
  totalMatches: number;
  matches: StandardSystemMatch[];
  /** Rows inside the OD-33 tolerance with no common basis (not_stated or different_basis):
   *  listed, never called matches; own count, same cap and the same order. */
  totalNoCommonBasis: number;
  noCommonBasis: StandardSystemMatch[];
}

/** No requirement → both lists empty. */
export function emptyMatchListing(): MatchListing {
  return { totalMatches: 0, matches: [], totalNoCommonBasis: 0, noCommonBasis: [] };
}

export interface StandardSystemMatchesResult extends MatchListing {
  projectId: string;
  reason: "matched" | "no_requirement";
  requirement: MatchRequirement | null;
  /** ISO alpha-2 the rows were filtered by; null = no valid country, not market-limited. */
  market: string | null;
}
