"use client";

import React from "react";
import { DESIGN_AID_NOTE } from "@/lib/calculations/shared/reference-only-parameters";
import { Pill } from "@/components/ui/Pill";
import type { DcscQuoteChoice } from "@/hooks/useRequestQuote";
import type { DcRatingBasis } from "@/lib/dc-systems/types";
import { readStoredRatingBasis } from "@/lib/quotes/dcsc-source-data";
import { formatRatingBasis, RATING_BASIS_NOT_STATED } from "@/lib/dc-systems/basis-match";

// EBATT-336: DC System Configurator (DCSC) draft. Fields mirror
// serializeDcscSourceData (src/lib/quotes/dcsc-source-data.ts) exactly.
// EBATT-679 Sprint 4: extracted from QuoteSourceCard so the card stays reviewable.
export interface SourceDataDcsc {
  calculationType: "dcsc_configurator";
  nominalBatteryVoltage: number;
  optimumBatteryCapacityAh: number;
  optimumChargerContinuousRatingA: number;
  continuousLoadCurrentA: number;
  totalLoadWatts: number;
  choice: DcscQuoteChoice;
  selectedSystemId?: string;
  estimatedLandedCost?: number;
  landedCostCurrency?: string;
  /** EBATT-466 (A06): optional, so payloads stored before this spec still parse. */
  capacityBasisNote?: string;
  /** EBATT-645 (OD-15): optional — DCSC quotes stored before EBATT-645 lack both. */
  dataVintage?: string;
  reviewStatus?: string;
  /** EBATT-679: display copies; the routing facts are the quote_requests columns. */
  publisherName?: string;
  systemVersion?: number;
  /** EBATT-678 OD-15: the option carried no price. */
  priceOnRequest?: true;
  /** EBATT-729: the basis shown beside the system; null = not stated; absent before EBATT-729. */
  ratingBasis?: DcRatingBasis | null;
  /** EBATT-766 premise: the load rows the sizing used; absent before EBATT-766. */
  loadProfile?: unknown[];
  /** EBATT-766 premise: the longest load duration, minutes; absent before EBATT-766. */
  durationMinutes?: number;
  /** EBATT-766 premise: the battery temperature, °C; absent before EBATT-766. */
  temperatureC?: number;
  /** EBATT-766 premise: the depth of discharge, percent; absent before EBATT-766. */
  depthOfDischargePercent?: number;
}

const DCSC_VINTAGE_UNKNOWN = "vintage unknown";
const DCSC_REVIEW_STATUS_UNKNOWN = "not recorded";

/** Label for each DCSC surface the serializer writes; the union is closed, so the lookup is total. */
export const DCSC_CHOICE_LABELS: Readonly<Record<DcscQuoteChoice, string>> = {
  cheapest: "Lowest cost",
  smallest: "Smallest footprint",
  option: "Ranked option",
};

/** Publisher fallback for DCSC payloads stored before EBATT-679. */
export const DCSC_PUBLISHER_UNKNOWN = "not recorded";

/** EBATT-729: the stored basis as text; "not recorded" for a quote stored before this spec. */
function storedBasisText(value: unknown): string {
  const basis = readStoredRatingBasis(value);
  if (basis === undefined) return DCSC_PUBLISHER_UNKNOWN;
  return basis === null ? RATING_BASIS_NOT_STATED : formatRatingBasis(basis);
}

/** One label/value line of the source card. */
export function DetailRow({ label, value }: { label: string; value: React.ReactNode }): React.ReactElement {
  return (
    <div className="flex justify-between text-sm">
      <span className="text-slate-400">{label}</span>
      <span className="text-slate-200 font-medium">{value}</span>
    </div>
  );
}

/**
 * EBATT-645 (BF-8, OD-15): DCSC price + INDICATIVE · <vintage> pill + review status; fallbacks for
 * pre-645 payloads, never a bare price. EBATT-679: an unpriced option flagged `priceOnRequest`
 * says so with its vintage instead of rendering nothing.
 */
function DcscPriceRows({ data }: { data: SourceDataDcsc }): React.ReactElement | null {
  const vintage = data.dataVintage ?? DCSC_VINTAGE_UNKNOWN;
  if (data.estimatedLandedCost == null) {
    if (data.priceOnRequest !== true) return null;
    return (
      <>
        <DetailRow label="Estimated Cost" value={`Price on request · ${vintage}`} />
        <DetailRow label="Review Status" value={data.reviewStatus ?? DCSC_REVIEW_STATUS_UNKNOWN} />
      </>
    );
  }
  const cost =
    data.landedCostCurrency != null
      ? `${data.landedCostCurrency} ${data.estimatedLandedCost}`
      : `${data.estimatedLandedCost}`;
  return (
    <>
      <DetailRow
        label="Estimated Cost"
        value={
          <span className="inline-flex items-baseline gap-2">
            <span>{cost}</span>
            <span data-testid="dc-price-vintage-quote">
              <Pill status="warn" label={`INDICATIVE · ${vintage}`} />
            </span>
          </span>
        }
      />
      <DetailRow label="Review Status" value={data.reviewStatus ?? DCSC_REVIEW_STATUS_UNKNOWN} />
    </>
  );
}

/** EBATT-766: the DCSC sizing premises, each row only when the stored payload carries it. */
function DcscPremiseRows({ data }: { data: SourceDataDcsc }): React.ReactElement {
  return (
    <>
      {Array.isArray(data.loadProfile) && (
        <DetailRow label="Load Profile" value={`${data.loadProfile.length} load(s)`} />
      )}
      {typeof data.durationMinutes === "number" && (
        <DetailRow label="Backup Duration" value={`${data.durationMinutes} min`} />
      )}
      {typeof data.temperatureC === "number" && (
        <DetailRow label="Battery Temperature" value={`${data.temperatureC}°C`} />
      )}
      {typeof data.depthOfDischargePercent === "number" && (
        <DetailRow label="Depth of Discharge" value={`${data.depthOfDischargePercent}%`} />
      )}
    </>
  );
}

/** The DCSC branch of QuoteSourceCard: sizing figures, recommendation, publisher, version and price. */
export function DcscSourceDetails({ data }: { data: SourceDataDcsc }): React.ReactElement {
  return (
    <div className="space-y-1.5">
      <DetailRow
        label="System Voltage"
        value={`${data.nominalBatteryVoltage}V`}
      />
      <DetailRow
        label="Battery Capacity"
        value={`${data.optimumBatteryCapacityAh} Ah`}
      />
      {/* EBATT-466 / ADR-017 (e), owner 2026-09-02 — STATIC, always rendered.
       *  Rendered from the SYMBOL, not from `data.capacityBasisNote`, so a
       *  quote stored before this spec still shows the label (SPEC §4.2).
       *  Qualifies the Battery Capacity row above; never hides it. */}
      <p
        data-testid="dc-capacity-design-aid-quote"
        className="text-xs text-slate-400"
      >
        {DESIGN_AID_NOTE}
      </p>
      <DetailRow
        label="Charger Rating"
        value={`${data.optimumChargerContinuousRatingA} A`}
      />
      <DetailRow
        label="Continuous Load"
        value={`${data.continuousLoadCurrentA} A`}
      />
      <DetailRow label="Total Load" value={`${data.totalLoadWatts} W`} />
      <DcscPremiseRows data={data} />
      <DetailRow label="Recommendation" value={DCSC_CHOICE_LABELS[data.choice]} />
      <DetailRow label="Publisher" value={data.publisherName ?? DCSC_PUBLISHER_UNKNOWN} />
      {typeof data.systemVersion === "number" && (
        <DetailRow label="Catalogue version" value={`v${data.systemVersion}`} />
      )}
      <DetailRow label="System rating basis" value={storedBasisText(data.ratingBasis)} />
      <DcscPriceRows data={data} />
    </div>
  );
}
