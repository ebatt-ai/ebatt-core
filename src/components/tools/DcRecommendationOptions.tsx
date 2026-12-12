/**
 * EBATT-678 §4.7 — the up-to-5 ranked options list shown under the
 * Cheapest/Smallest cards. OD-37 (EBATT-703, amending OD-15): a price whose
 * vintage ended more than 24 months ago is shown as "price on request" in every
 * market and for every publisher, with the vintage still named. DV-1: the options
 * list priced systems by indicative landed cost first, then price-on-request
 * systems by battery capacity (then charger amps, then id) — never by the price
 * nobody is shown. Pure presentational and client-safe: values are rendered
 * as-received, and NO derived sizing (surplus, heat load, footprint, or rating
 * factor) is printed. EBATT-729 adds each row's catalogue battery Ah with its
 * rating basis from the payload, or "Rating basis not stated": a label, not a
 * sizing — so this is not a DCSC attribution surface
 * (DCSC_ATTRIBUTION_SURFACES stays 11).
 */
import React from "react";
import { Pill } from "@/components/ui/Pill";
import { Button } from "@/components/ui/Button";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import type { DcRecommendOptionPayload } from "@/lib/dc-systems/types";
import { formatRatingBasis } from "@/lib/dc-systems/basis-match";

export const PRICE_ON_REQUEST_NOTE =
  "Price on request — this catalogue price is more than 24 months old, so it is not shown.";
export const OPTIONS_HEADING =
  "Options (up to 5): priced systems by indicative landed cost, then price on request by battery capacity:";
export const NO_PRICED_OPTIONS_HEADING = "No system with a current price — price on request:";
export const CUSTODIAN_BADGE = "eBatt reference catalogue";
export const OPTION_QUOTE_LABEL = "Request a quote for this option";

export interface DcRecommendationOptionsProps {
  options: readonly DcRecommendOptionPayload[];
  /** True when no priced candidate exists, so the heading explains the empty cards. */
  noPricedCandidate: boolean;
  /** EBATT-679: per-option request-quotes action. Absent → no button (render
   *  byte-identical where unused, mirroring the cards). */
  onRequestQuotes?: (rec: DcRecommendOptionPayload, choice: "option") => void;
}

/** The row's owner, or null when the payload names none — a badge is never
 *  invented for a row with no publisher (claim/effect parity). */
function trustBadge(opt: DcRecommendOptionPayload): string | null {
  if (opt.publisherOrgId === OPERATOR_ORG_ID) return CUSTODIAN_BADGE;
  if (typeof opt.publisherName === "string" && opt.publisherName.length > 0) {
    return `Published by ${opt.publisherName}`;
  }
  return null;
}

function OptionItem({
  opt,
  onRequestQuotes,
}: {
  opt: DcRecommendOptionPayload;
  onRequestQuotes?: (rec: DcRecommendOptionPayload, choice: "option") => void;
}): React.JSX.Element {
  const badge = trustBadge(opt);
  return (
    <li
      data-testid="dc-recommendation-option"
      className="border border-rim-hair rounded-sm p-3 space-y-1"
    >
      <p className="text-sm text-ink-bright">{opt.system.vendorDescription}</p>
      <p className="font-mono text-xs text-ink-3">{opt.genericSystemId}</p>
      {badge !== null && <p className="text-xs text-ink-2">{badge}</p>}
      {"priceOnRequest" in opt ? (
        <>
          <Pill status="idle" label={`Price on request · ${opt.dataVintage}`} />
          <p className="text-xs text-ink-3">{PRICE_ON_REQUEST_NOTE}</p>
        </>
      ) : (
        <div className="flex items-baseline gap-2">
          <span className="font-mono tabular-nums text-ink-bright text-base">
            {opt.estimatedLandedCost.toLocaleString("en-US", { maximumFractionDigits: 0 })}
          </span>
          <span className="font-mono text-xs text-ink-3">{opt.landedCostCurrency}</span>
          <Pill status="warn" label={`INDICATIVE · ${opt.dataVintage}`} />
        </div>
      )}
      <p className="text-xs text-ink-3">Review status: {opt.reviewStatus}</p>
      <p data-testid="dc-recommendation-option-basis" className="text-xs text-ink-3">
        {`Battery ${opt.system.batteryCapacityAmpHours.toLocaleString("en-US", { maximumFractionDigits: 1 })} Ah · ${formatRatingBasis(opt.ratingBasis)}`}
      </p>
      {onRequestQuotes !== undefined && (
        <Button variant="secondary" onClick={() => onRequestQuotes(opt, "option")}>
          {OPTION_QUOTE_LABEL}
        </Button>
      )}
    </li>
  );
}

export function DcRecommendationOptions({
  options,
  noPricedCandidate,
  onRequestQuotes,
}: DcRecommendationOptionsProps): React.JSX.Element | null {
  if (options.length === 0) return null;
  return (
    <section className="space-y-2">
      <p className="text-xs text-ink-3">
        {noPricedCandidate ? NO_PRICED_OPTIONS_HEADING : OPTIONS_HEADING}
      </p>
      <ol data-testid="dc-recommendation-options" className="space-y-2">
        {options.map((opt) => (
          <OptionItem key={opt.system.id} opt={opt} onRequestQuotes={onRequestQuotes} />
        ))}
      </ol>
    </section>
  );
}
