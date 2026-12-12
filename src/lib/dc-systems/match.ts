/**
 * EBATT-686 §4.5 / A1 / A7: the OD-33 matcher. Applies the engine's lower-bound filter
 * (same voltage, Ah ≥, charger A ≥) plus the owner-tunable upper bound (need × 1.25) over the
 * rows `prefilterCandidateDcSystems` already reduced, then orders and decorates the matches.
 *
 * A7 limitation (§2.6): the origin exclusion is by row id. A newer published version of the
 * origin system carries a new row id, so it is NOT excluded as "the origin" — it is a
 * legitimate replacement candidate, and its version is on the match.
 *
 * EBATT-729 (OD-39, DV-3) splits the feasible rows: `totalMatches` counts `same_basis` rows only,
 * and the rest are listed in `noCommonBasis` and never called matches.
 *
 * `server-only`: it imports the sizing engine.
 */
import "server-only";
import type { DcCatalogSystemInput } from "@/lib/calculations/shared/dc-system-types";
import { filterCandidateSystems } from "@/lib/calculations/server/dc-system/engine";
import type { RoomDimensions } from "@/lib/project-context/types";
import { compareRatingBasis } from "./basis-match";
import { compareOnFit, isWithheld, type PriceRule } from "./market-recommend";
import { buildMatchDifferences, comparePrices, enclosureFitsRoom } from "./match-differences";
import type {
  MatchDesignPick,
  MatchListing,
  MatchPrice,
  MatchRequirement,
  StandardSystemMatch,
} from "./match-types";
import { mapDcSystemRowToCatalogInput, ratingBasisOf, type DcSystemCandidateRow } from "./types";

export interface MatchContext {
  pick: MatchDesignPick | null;
  room: RoomDimensions;
  /** project.dcOrigin?.standardSystemId — excluded from the matches (§2.6). */
  originId: number | null;
  priceRule: PriceRule;
  maxMatches: number;
}

/** OD-33 upper bound on top of the engine's lower-bound filter (inclusive). */
export function withinUpperBound(requirement: MatchRequirement, c: DcCatalogSystemInput): boolean {
  const ahMax = requirement.optimumBatteryCapacityAh * requirement.upperTolerance;
  const chargerNeed = requirement.optimumChargerContinuousRatingA;
  return (
    c.batteryCapacityAmpHours <= ahMax &&
    (chargerNeed === null || c.chargerAmps <= chargerNeed * requirement.upperTolerance)
  );
}

/** §2.3: null when OD-15 withholds the row or its price is not positive. */
function availablePrice(c: DcCatalogSystemInput, withheld: boolean): MatchPrice | null {
  if (withheld || c.totalPrice <= 0) return null;
  return { amount: c.totalPrice, currency: c.currencyType };
}

function toMatch(
  requirement: MatchRequirement,
  c: DcCatalogSystemInput,
  byId: ReadonlyMap<number, DcSystemCandidateRow>,
  ctx: MatchContext,
): StandardSystemMatch {
  // `c` was mapped from `rows`, so the lookup cannot miss (market-recommend.ts isWithheld idiom).
  const row = byId.get(c.id)!;
  const price = availablePrice(c, isWithheld(c, byId, ctx.priceRule));
  const comparison = comparePrices(ctx.pick, price);
  const basis = ratingBasisOf(row);
  const match: StandardSystemMatch = {
    standardSystemId: c.id,
    version: row.version,
    publisherOrgId: row.publisher_org_id ?? "",
    publisherName: row.publisher_name,
    brandName: row.brand_name,
    vendorDescription: c.vendorDescription,
    batteryVoltage: c.batteryVoltage,
    batteryCapacityAmpHours: c.batteryCapacityAmpHours,
    chargerAmps: c.chargerAmps,
    reviewStatus: row.review_status,
    dataVintage: row.data_vintage,
    price,
    enclosureFit: enclosureFitsRoom(row, ctx.room),
    differences: buildMatchDifferences(requirement, row, ctx.pick),
    basisMatch: compareRatingBasis(requirement.ratingBasis, basis),
    ratingBasis: basis,
  };
  if (comparison !== null) match.priceComparison = comparison;
  return match;
}

/**
 * DV-3: feasible rows (OD-33 tolerance, origin and pick excluded) in fit order, split into
 * same_basis matches and the rows with no common basis. Each list is capped at maxMatches and
 * counted before the cap, and both keep the same fit order.
 */
export function matchStandardSystems(
  requirement: MatchRequirement,
  rows: readonly DcSystemCandidateRow[],
  ctx: MatchContext,
): MatchListing {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const pickId = ctx.pick?.systemId ?? null;
  const candidates = rows
    .map(mapDcSystemRowToCatalogInput)
    .filter(
      (c): c is DcCatalogSystemInput => c !== null && c.id !== ctx.originId && c.id !== pickId,
    );
  const feasible = filterCandidateSystems(
    {
      nominalBatteryVoltage: requirement.nominalBatteryVoltage,
      optimumBatteryCapacityAh: requirement.optimumBatteryCapacityAh,
      optimumChargerContinuousRatingA: requirement.optimumChargerContinuousRatingA ?? 0,
    },
    candidates,
  ).filter((c) => withinUpperBound(requirement, c));
  feasible.sort(compareOnFit);
  const same: DcCatalogSystemInput[] = [];
  const other: DcCatalogSystemInput[] = [];
  for (const c of feasible) {
    const basis = compareRatingBasis(requirement.ratingBasis, ratingBasisOf(byId.get(c.id)!));
    (basis === "same_basis" ? same : other).push(c);
  }
  const decorate = (list: DcCatalogSystemInput[]): StandardSystemMatch[] =>
    list.slice(0, ctx.maxMatches).map((c) => toMatch(requirement, c, byId, ctx));
  return {
    totalMatches: same.length,
    matches: decorate(same),
    totalNoCommonBasis: other.length,
    noCommonBasis: decorate(other),
  };
}
