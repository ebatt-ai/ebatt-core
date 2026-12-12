/**
 * EBATT-686 §4.6 / A2: the OD-33 match pipeline once — project → requirement → SQL prefilter →
 * matcher, with the OD-37 price-age rule applied to BOTH sides of the comparison
 * (the catalogue row inside match.ts; the project's own pick here, A2): an aged price gives no
 * price to compare, in every market and for every publisher (an absent or unparseable vintage
 * counts as aged).
 *
 * `server-only`: it reaches the sizing engine through match.ts.
 */
import "server-only";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ProjectContext } from "@/lib/project-context/types";
import { isPriceAged, type PriceRule } from "./market-recommend";
import { deriveMatchRequirement, projectDesignPick, projectMarket } from "./match-requirement";
import {
  emptyMatchListing,
  STANDARD_SYSTEM_MATCH_VALUES,
  type MatchDesignPick,
  type StandardSystemMatchesResult,
} from "./match-types";
import { matchStandardSystems } from "./match";
import { prefilterCandidateDcSystems } from "./queries";

/** A2 under OD-37: a pick whose price is aged (an absent or unparseable vintage counts as aged)
 *  gives no price to compare, whoever published it and whatever the market. Null here means
 *  "no price on the project side", not "no pick". */
function comparedPick(pick: MatchDesignPick | null, priceRule: PriceRule): MatchDesignPick | null {
  if (pick === null || pick.price === null) return pick;
  return isPriceAged(pick.dataVintage ?? "", priceRule.now) ? { ...pick, price: null } : pick;
}

/** §4.6: the exact `result` of GET /api/v1/standard-systems/matches. `now` is injectable so the
 *  OD-37 boundary is testable. No requirement → no D1 statement at all (case 9). */
export async function runStandardSystemMatch(
  db: D1Database,
  project: ProjectContext,
  now: Date = new Date(),
): Promise<StandardSystemMatchesResult> {
  const { upperTolerance, maxMatches } = STANDARD_SYSTEM_MATCH_VALUES;
  const market = projectMarket(project);
  const requirement = deriveMatchRequirement(project, upperTolerance);
  if (requirement === null) {
    return {
      projectId: project.id,
      reason: "no_requirement",
      requirement: null,
      market,
      ...emptyMatchListing(),
    };
  }
  const rows = await prefilterCandidateDcSystems(
    db,
    {
      nominalBatteryVoltage: requirement.nominalBatteryVoltage,
      optimumChargerContinuousRatingA: requirement.optimumChargerContinuousRatingA ?? 0,
      optimumBatteryCapacityAh: requirement.optimumBatteryCapacityAh,
    },
    market ?? undefined,
  );
  const priceRule = { now };
  const listing = matchStandardSystems(requirement, rows, {
    pick: comparedPick(projectDesignPick(project), priceRule),
    room: project.roomDimensions,
    originId: project.dcOrigin?.standardSystemId ?? null,
    priceRule,
    maxMatches,
  });
  return { projectId: project.id, reason: "matched", requirement, market, ...listing };
}
