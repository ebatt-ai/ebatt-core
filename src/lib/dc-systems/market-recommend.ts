/**
 * Market-aware recommendation composition (EBATT-678 §4.5, Sprint 2; EBATT-703
 * Sprint 1 adds DV-1 ordering; EBATT-709 Sprint 6 changes which row is Smallest).
 *
 * Partitions the prefiltered catalogue into priced and price-on-request rows, so
 * `cheapest` is chosen over priced candidates only (Decision 2). DV-1: the
 * price-on-request options are ordered by technical fit — battery Ah, then
 * charger A, then id — never by the withheld landed cost, and only the at most
 * DC_MAX_RECOMMEND_OPTIONS rows that will be served go through the engine.
 * `smallest` is over **every feasible row**, priced or not: the least footprint,
 * tie-broken by id and never by price (`smallestOnFit`, EBATT-709 DV-1), so it can
 * be a price-on-request payload.
 * The OD-37 price-age rule — ADR-054 rule 4, amending OD-15 — withholds a row's price
 * whenever its data vintage ended more than 24 months ago: in every market, for every
 * publisher, with the vintage still named (DV-5). The custodian/publisher distinction
 * plays no part in the rule. The rule itself lives in `./pick-price` (client-safe) and
 * is re-exported here for the server's readers.
 *
 * `server-only`: the engine is a server module.
 */
import "server-only";
import {
  filterCandidateSystems,
  recommendDcSystems,
} from "@/lib/calculations/server/dc-system/engine";
import {
  DC_MAX_RECOMMEND_OPTIONS,
  type DcCatalogSystemInput,
  type DcRecommendOptions,
  type DcRecommendedSystem,
  type DcSystemRequirement,
} from "@/lib/calculations/shared/dc-system-types";
import { decorateRecommendation } from "./recommend-payload";
import { isPriceAged } from "./pick-price";
import {
  mapDcSystemRowToCatalogInput,
  ratingBasisOf,
  type DcPriceOnRequestOptionPayload,
  type DcRecommendedSystemPayload,
  type DcRecommendOptionPayload,
  type DcSystemCandidateRow,
} from "./types";

// OD-37's rule is owned by the client-safe module; the server runs the same function object.
export { PRICE_AGE_MONTHS, isPriceAged } from "./pick-price";

/** The clock the rule reads; injectable so the 24-month boundary is testable. Sprint 1 carried a
 *  publisher flag alongside `now`; sprint 5 removed it, leaving `{ now }`. */
export interface PriceRule {
  now: Date;
}

export interface DcMarketRecommendation {
  cheapest: DcRecommendedSystemPayload | null;
  /** DV-1 (EBATT-709): least footprint over every feasible row; price on request when withheld. */
  smallest: DcRecommendOptionPayload | null;
  options: DcRecommendOptionPayload[];
  candidateCount: number;
  deliveryEstimated: boolean;
}

/** The catalogue system without any price-bearing key — built field by field so
 *  a new price field added to the contract fails to compile here. */
function unpricedSystem(
  s: DcCatalogSystemInput,
): Omit<DcCatalogSystemInput, "totalPrice" | "currencyType"> {
  return {
    id: s.id,
    batteryVoltage: s.batteryVoltage,
    chargerAmps: s.chargerAmps,
    batteryCapacityAmpHours: s.batteryCapacityAmpHours,
    chargerEnclosureHeightMm: s.chargerEnclosureHeightMm,
    chargerEnclosureWidthMm: s.chargerEnclosureWidthMm,
    chargerEnclosureDepthMm: s.chargerEnclosureDepthMm,
    chargerEnclosureDescription: s.chargerEnclosureDescription,
    batteryEnclosureHeightMm: s.batteryEnclosureHeightMm,
    batteryEnclosureWidthMm: s.batteryEnclosureWidthMm,
    batteryEnclosureDepthMm: s.batteryEnclosureDepthMm,
    batteryEnclosureDescription: s.batteryEnclosureDescription,
    chargerInputSupply: s.chargerInputSupply,
    chargerInputMcbPolesCount: s.chargerInputMcbPolesCount,
    chargerInputMcbPolesRating: s.chargerInputMcbPolesRating,
    vendorDescription: s.vendorDescription,
    countryOfOrigin: s.countryOfOrigin,
    originLatitudeDeg: s.originLatitudeDeg,
    originLongitudeDeg: s.originLongitudeDeg,
  };
}

/** The price-on-request option, built field by field (never spread-then-delete,
 *  so a future price key cannot leak). Carries the OD-39 rating basis of the row
 *  and still no price key. */
function decoratePriceOnRequest(
  rec: DcRecommendedSystem,
  rowsById: ReadonlyMap<number, DcSystemCandidateRow>,
): DcPriceOnRequestOptionPayload {
  const row = rowsById.get(rec.system.id);
  // Same programming-error contract as decorateRecommendation: the option was
  // ranked from these rows, so a miss is a bug, not a data state.
  if (row === undefined) {
    throw new Error(`recommended dc_systems id ${rec.system.id} missing from prefilter rows`);
  }
  return {
    system: unpricedSystem(rec.system),
    surplusChargingCapacity: rec.surplusChargingCapacity,
    surplusBatteryCapacity: rec.surplusBatteryCapacity,
    typicalHeatLoadW: rec.typicalHeatLoadW,
    footprintSqMm: rec.footprintSqMm,
    genericSystemId: rec.genericSystemId,
    reviewStatus: row.review_status,
    dataVintage: row.data_vintage,
    publisherOrgId: row.publisher_org_id ?? "",
    publisherName: row.publisher_name,
    brandName: row.brand_name,
    systemVersion: row.version,
    priceOnRequest: true,
    ratingBasis: ratingBasisOf(row),
  };
}

/** DV-1: the order the matcher uses (match.ts) — battery Ah, then charger A,
 *  then id; never price. */
export function compareOnFit(a: DcCatalogSystemInput, b: DcCatalogSystemInput): number {
  return (
    a.batteryCapacityAmpHours - b.batteryCapacityAmpHours ||
    a.chargerAmps - b.chargerAmps ||
    a.id - b.id
  );
}

/** OD-37 / DV-5: withheld iff the row's vintage is aged — any market, any publisher. */
export function isWithheld(
  candidate: DcCatalogSystemInput,
  rowsById: ReadonlyMap<number, DcSystemCandidateRow>,
  priceRule: PriceRule,
): boolean {
  return isPriceAged(rowsById.get(candidate.id)!.data_vintage, priceRule.now);
}

/** DV-1 / EBATT-709: the engine's footprint (engine.ts:205-207), which it computes inline and does
 *  not export; copied here and pinned to the engine's own output by a parity test. */
export function footprintOf(c: DcCatalogSystemInput): number {
  return (
    c.chargerEnclosureWidthMm * c.chargerEnclosureDepthMm +
    c.batteryEnclosureWidthMm * c.batteryEnclosureDepthMm
  );
}

/** DV-1: the least footprint over every feasible row, priced or not; ties by id, never by price. */
export function smallestOnFit(
  feasible: readonly DcCatalogSystemInput[],
): DcCatalogSystemInput | null {
  let best: DcCatalogSystemInput | null = null;
  for (const c of feasible) {
    if (best === null) {
      best = c;
      continue;
    }
    const d = footprintOf(c) - footprintOf(best);
    if (d < 0 || (d === 0 && c.id < best.id)) best = c;
  }
  return best;
}

/** Evaluates the one chosen row through the engine for its derived fields, then decorates it
 *  priced or price on request by the same rule as the options. */
function decorateSmallest(
  requirement: DcSystemRequirement,
  row: DcCatalogSystemInput,
  withheld: ReadonlySet<number>,
  byId: ReadonlyMap<number, DcSystemCandidateRow>,
  options: DcRecommendOptions,
): DcRecommendOptionPayload {
  const rec = recommendDcSystems(requirement, [row], options).cheapest;
  // `row` passed filterCandidateSystems already, so the engine returns it; a miss is a bug.
  if (rec === null) throw new Error(`smallest dc_systems id ${row.id} not re-evaluated by the engine`);
  return withheld.has(row.id) ? decoratePriceOnRequest(rec, byId) : decorateRecommendation(rec, byId)!;
}

/** Ranks priced candidates for `cheapest`, so it is over priced rows only. DV-1: `smallest` is over
 *  every feasible row (EBATT-709) and is price on request when that row is withheld; the withheld
 *  options are chosen and served on technical fit, never on the price nobody is shown. */
export function recommendForMarket(
  requirement: DcSystemRequirement,
  rows: readonly DcSystemCandidateRow[],
  options: DcRecommendOptions,
  priceRule: PriceRule,
): { recommendation: DcMarketRecommendation; skippedOriginRows: number } {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const candidates = rows
    .map(mapDcSystemRowToCatalogInput)
    .filter((c): c is DcCatalogSystemInput => c !== null);
  // One filter: candidateCount counts every feasible row, not only the few evaluated below.
  const feasible = filterCandidateSystems(requirement, candidates);
  const smallestRow = smallestOnFit(feasible);
  const withheld = new Set(feasible.filter((c) => isWithheld(c, byId, priceRule)).map((c) => c.id));
  const priced = recommendDcSystems(requirement, feasible.filter((c) => !withheld.has(c.id)), options);
  const room = Math.max(0, DC_MAX_RECOMMEND_OPTIONS - priced.options.length);
  const onFit = feasible.filter((c) => withheld.has(c.id)).sort(compareOnFit).slice(0, room);
  return {
    recommendation: {
      cheapest: decorateRecommendation(priced.cheapest, byId),
      smallest:
        smallestRow === null ? null : decorateSmallest(requirement, smallestRow, withheld, byId, options),
      options: [
        ...priced.options.map((o) => decorateRecommendation(o, byId)!),
        ...evaluateInOrder(requirement, onFit, options).map((o) => decoratePriceOnRequest(o, byId)),
      ],
      candidateCount: feasible.length,
      deliveryEstimated: priced.deliveryEstimated,
    },
    skippedOriginRows: rows.length - candidates.length,
  };
}

/** Evaluates only the unpriced rows already chosen on fit, then restores that
 *  order: the engine sorts its output by landed cost again (engine.ts:217-219),
 *  which is frozen. */
function evaluateInOrder(
  requirement: DcSystemRequirement,
  onFit: readonly DcCatalogSystemInput[],
  options: DcRecommendOptions,
): DcRecommendedSystem[] {
  const byId = new Map(
    recommendDcSystems(requirement, onFit, options).options.map((o) => [o.system.id, o]),
  );
  return onFit.map((c) => byId.get(c.id)!);
}
