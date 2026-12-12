/**
 * EBATT-729 Sprint 4: the DCSC quote source-data serialiser, moved verbatim from
 * `src/hooks/useRequestQuote.ts`, so the configurator, the source card and the §8.A
 * probe build the payload in one place. It adds `ratingBasis` (OD-39 / DV-3: the
 * basis shown beside the system), `dcscPickSourceFields` and `readStoredRatingBasis`.
 * Client-safe: no `server-only`, no `"use client"`, no runtime dependency beyond a
 * constant the disclosure surfaces already import.
 */
import type {
  DcSystemCalculationInput,
  DcSystemNumericOutputs,
} from "@/lib/calculations/shared/dc-system-types";
import type {
  DcRatingBasis,
  DcRecommendOptionPayload,
  DcSystemReviewStatus,
} from "@/lib/dc-systems/types";
import { DESIGN_AID_NOTE } from "@/lib/calculations/shared/reference-only-parameters";
import type { DcscSizingPremises } from "@/lib/quotes/sizing-premises";

/** Which DCSC surface the quote came from. "option" = one of the ranked options (EBATT-678). */
export type DcscQuoteChoice = "cheapest" | "smallest" | "option";

/**
 * Serialize DC System Configurator state to source-data JSON for a
 * `dcsc_configurator` quote request.
 *
 * Unlike the IEEE485/hybrid serializers, this payload stays outside
 * `sourceDataSchema` (that discriminatedUnion has no `dcsc_configurator` branch:
 * the AI tool must not author DCSC RFQs). Its sizing premises are typed by
 * `dcscPremisesSchema` (`sizing-premises.ts`), which `POST /api/v1/quotes`
 * enforces from EBATT-766 Sprint 4. `QuoteSourceCard`'s DC render branch reads
 * these fields back via a raw `JSON.parse`, so the field names here and there
 * are authored together.
 *
 * EBATT-466 (A06) Sprint 4 adds `capacityBasisNote`, carrying ADR-017 ruling
 * (e)'s design-aid disclosure onto the stored payload. It is written from the
 * imported constant, never off `params.requirement`: `DcSystemNumericOutputs`
 * does not declare the field (it lives on the display/demand result types), and
 * SPEC §4.2 wants client surfaces to reference the symbol so a quote stored
 * before this spec still renders the label.
 *
 * EBATT-679 Sprint 4 adds `publisherName`, `systemVersion` and `priceOnRequest`:
 * display copies for the source card, ignored by routing (the routing facts are
 * the `quote_requests` columns). Appended and dropped when undefined.
 *
 * EBATT-729 adds `ratingBasis`, appended last and dropped when undefined.
 *
 * EBATT-766 Sprint 2 adds the REQUIRED `premises`, written directly after
 * `totalLoadWatts` (so `ratingBasis` stays last); every caller's output changes.
 */
export function serializeDcscSourceData(params: {
  nominalBatteryVoltage: number;
  requirement: DcSystemNumericOutputs;
  choice: DcscQuoteChoice;
  selectedSystemId?: string;
  estimatedLandedCost?: number;
  landedCostCurrency?: string;
  /** EBATT-645 (BF-8, OD-15): the priced system's catalog vintage and review status. */
  dataVintage: string;
  reviewStatus: DcSystemReviewStatus;
  /** EBATT-679: display copies; the stored routing facts are the quote_requests columns. */
  publisherName?: string;
  systemVersion?: number;
  /** EBATT-678 OD-15: the option carried no price. */
  priceOnRequest?: true;
  /** EBATT-729: the basis shown beside the system; null = not stated; absent on payloads
   *  from before EBATT-725. Appended last; dropped when undefined. */
  ratingBasis?: DcRatingBasis | null;
  /** EBATT-766: the sizing premises (`dcscSizingPremises`); required on every new payload. */
  premises: DcscSizingPremises;
}): string {
  const r = params.requirement;
  return JSON.stringify({
    calculationType: "dcsc_configurator",
    nominalBatteryVoltage: params.nominalBatteryVoltage,
    optimumBatteryCapacityAh: r.optimumBatteryCapacityAh,
    optimumChargerContinuousRatingA: r.optimumChargerContinuousRatingA,
    continuousLoadCurrentA: r.continuousLoadCurrentA,
    totalLoadWatts: r.totalLoadWatts,
    loadProfile: params.premises.loadProfile, // EBATT-766 premises (sizing-premises.ts)
    durationMinutes: params.premises.durationMinutes,
    temperatureC: params.premises.temperatureC,
    depthOfDischargePercent: params.premises.depthOfDischargePercent,
    choice: params.choice,
    selectedSystemId: params.selectedSystemId,
    estimatedLandedCost: params.estimatedLandedCost,
    landedCostCurrency: params.landedCostCurrency,
    dataVintage: params.dataVintage, // EBATT-645 (OD-15) — the label beside the price
    reviewStatus: params.reviewStatus,
    capacityBasisNote: DESIGN_AID_NOTE, // ADR-017 (e), EBATT-466 — static, by symbol
    publisherName: params.publisherName,
    systemVersion: params.systemVersion,
    priceOnRequest: params.priceOnRequest,
    ratingBasis: params.ratingBasis,
  });
}

/**
 * EBATT-766: the DCSC sizing premises, from the calculation input the requirement came from.
 * Rows keep only `isContinuous`, `powerWatts` and `durationMinutes`. An empty `loads` gives
 * `Math.max()` = -Infinity, which `JSON.stringify` writes as `null` and the premise check
 * refuses; `buildCalculationInput` never yields an empty `loads` from the configurator.
 */
export function dcscSizingPremises(input: DcSystemCalculationInput): DcscSizingPremises {
  return {
    loadProfile: input.loads.map(({ isContinuous, powerWatts, durationMinutes }) => ({
      isContinuous,
      powerWatts,
      durationMinutes,
    })),
    durationMinutes: Math.max(...input.loads.map((l) => l.durationMinutes)),
    temperatureC: input.batteryTemperatureDegreesC,
    depthOfDischargePercent: input.depthOfDischargePercent,
  };
}

/** The pick-dependent fields of a DCSC quote, from the option the buyer clicked. A
 *  price-on-request option has no price keys at either level (OD-15/OD-37). */
export function dcscPickSourceFields(rec: DcRecommendOptionPayload): {
  selectedSystemId: string;
  estimatedLandedCost?: number;
  landedCostCurrency?: string;
  priceOnRequest?: true;
  dataVintage: string;
  reviewStatus: DcRecommendOptionPayload["reviewStatus"];
  publisherName?: string;
  systemVersion?: number;
  ratingBasis?: DcRatingBasis | null;
} {
  const priced = !("priceOnRequest" in rec);
  return {
    selectedSystemId: rec.genericSystemId,
    estimatedLandedCost: priced ? rec.estimatedLandedCost : undefined,
    landedCostCurrency: priced ? rec.landedCostCurrency : undefined,
    priceOnRequest: priced ? undefined : true,
    dataVintage: rec.dataVintage,
    reviewStatus: rec.reviewStatus,
    publisherName: rec.publisherName,
    systemVersion: rec.systemVersion,
    ratingBasis: rec.ratingBasis,
  };
}

/** A finite number, narrowed from an untrusted stored value. */
function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** A stored `ratingBasis` (raw JSON.parse of sourceDataJson): the object when its three
 *  members are finite numbers, null when stored null, undefined when absent or malformed. */
export function readStoredRatingBasis(value: unknown): DcRatingBasis | null | undefined {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const { rateHours, endCellVoltage, refTempC } = value as Record<string, unknown>;
  if (!isFiniteNumber(rateHours) || !isFiniteNumber(endCellVoltage) || !isFiniteNumber(refTempC)) {
    return undefined;
  }
  return { rateHours, endCellVoltage, refTempC };
}
