/**
 * The /recommend pipeline, once: demand → SQL prefilter → row mapper → engine
 * → decorate (EBATT-677 Sprint 1, spec §4.1). Shared by
 * POST /api/v1/dc-systems/recommend and the publisher ranking preview so both
 * rank candidates by construction, never by a re-implementation.
 *
 * EBATT-678 Sprint 2: an optional deliveryCountry filters rows by
 * market_countries (NULL = unrestricted). OD-37 (ADR-054 rule 4, amending
 * OD-15): a price whose vintage ended more than 24 months ago is withheld in
 * every market and for every publisher; the payload carries up to 5 options.
 *
 * `server-only`: the engine and the prefilter are server modules.
 */
import "server-only";
import type { D1Database } from "@/lib/cloudflare-types";
import { computeDcSystemDemand } from "@/lib/calculations/server/dc-system/engine";
import type { DcSystemDemandResult } from "@/lib/calculations/shared/dc-system-types";
import { prefilterCandidateDcSystems } from "./queries";
import { recommendForMarket, type DcMarketRecommendation } from "./market-recommend";
import type { DcSystemRecommendInput } from "./schemas";
import type { DcSystemCandidateRow } from "./types";

/** The exact `result` of POST /api/v1/dc-systems/recommend (field order kept:
 *  it is serialised, and the Sprint 1 A3 parity check stringifies it). */
export interface DcSystemRecommendPayload {
  requirement: DcSystemDemandResult;
  /** A4: `deliveryCountry` echoes the request (null when none was sent). */
  recommendation: DcMarketRecommendation & { deliveryCountry: string | null };
  skippedOriginRows: number;
}

/** What one pipeline run produced: the route payload plus the prefilter rows
 *  the candidates were mapped from (published rows only, publisher joined). */
export interface DcSystemRecommendRun {
  payload: DcSystemRecommendPayload;
  rows: DcSystemCandidateRow[];
}

/** Run the /recommend pipeline once. Throws DcSystemEngineError exactly as the
 *  engine does; callers map it to a 400 (the #304 class rule). `now` is
 *  injectable so the price-age rule is testable at its boundary (A1). */
export async function runDcSystemRecommendation(
  db: D1Database,
  input: DcSystemRecommendInput,
  now: Date = new Date(),
): Promise<DcSystemRecommendRun> {
  const requirement = computeDcSystemDemand(input.calculation);
  const country = input.deliveryCountry;
  const rows = await prefilterCandidateDcSystems(
    db,
    {
      nominalBatteryVoltage: input.calculation.nominalBatteryVoltage,
      optimumChargerContinuousRatingA: requirement.optimumChargerContinuousRatingA,
      optimumBatteryCapacityAh: requirement.optimumBatteryCapacityAh,
    },
    country,
  );
  const { recommendation, skippedOriginRows } = recommendForMarket(
    {
      nominalBatteryVoltage: input.calculation.nominalBatteryVoltage,
      optimumBatteryCapacityAh: requirement.optimumBatteryCapacityAh,
      optimumChargerContinuousRatingA: requirement.optimumChargerContinuousRatingA,
    },
    rows,
    { landedCostCurrency: input.landedCostCurrency, delivery: input.delivery },
    { now },
  );
  return {
    payload: {
      requirement,
      recommendation: { ...recommendation, deliveryCountry: country ?? null },
      skippedOriginRows,
    },
    rows,
  };
}
