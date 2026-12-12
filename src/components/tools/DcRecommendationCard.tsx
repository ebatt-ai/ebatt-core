/**
 * EBATT-729 Sprint 3 — the Cheapest/Smallest recommendation card and its `Row`,
 * moved verbatim from `DcRecommendationCards.tsx` (EBATT-305 Sprint 3, spec
 * §4.3/§2.6). Pure presentational: values are rendered as received, never
 * recalculated.
 *
 * It gains two rows after "Footprint": the row's catalogue battery capacity and
 * that figure's rating basis from the payload (OD-39, DV-3), or "Rating basis
 * not stated". That is a label, not a sizing or a comparison: the configurator
 * still compares its own need with each row's Ah on an unstated basis
 * (EBATT-729 spec §2, out of scope).
 */
import React from "react";
import type { DcRecommendOptionPayload } from "@/lib/dc-systems/types";
import type { DcscQuoteChoice } from "@/hooks/useRequestQuote";
import type { DcSendChoice } from "@/lib/dc-systems/send-to-studio";
import { Button } from "@/components/ui/Button";
import { DcPickPrice } from "./DcPickPrice";
import { formatRatingBasis } from "@/lib/dc-systems/basis-match";

/** Fractions from the engine (1 - required/available) render ×100 (plan D5). */
function percent(fraction: number): string {
  return `${(fraction * 100).toFixed(1)} %`;
}

function dims(heightMm: number, widthMm: number, depthMm: number): string {
  return `${heightMm} × ${widthMm} × ${depthMm} mm`;
}

/**
 * EBATT-496: `chargerInputSupply` is a phase/pole count, not a voltage. Across
 * all 2,183 rows of migrations/0064_dc-systems-catalog-seed.sql it holds only
 * 2 or 3, always equal to chargerInputMcbPolesCount. The `-wire` fallback is
 * deliberate: the column's semantics are under review (spec §9), and asserting
 * a phase the data cannot support is the defect being fixed. Do not throw.
 */
function inputSupplyLabel(phases: number): string {
  if (phases === 3) return "Three-phase";
  if (phases === 2) return "Single-phase";
  return `${phases}-wire`;
}

export function Row({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-xs text-ink-3">{label}</dt>
      <dd className="font-mono tabular-nums text-sm text-ink">{value}</dd>
    </div>
  );
}

export function RecommendationCard({
  heading,
  rec,
  choice,
  onSend,
  onRequestQuotes,
}: {
  heading: string;
  rec: DcRecommendOptionPayload;
  choice: DcSendChoice;
  onSend?: (rec: DcRecommendOptionPayload, choice: DcSendChoice) => void;
  onRequestQuotes?: (rec: DcRecommendOptionPayload, choice: DcscQuoteChoice) => void;
}): React.JSX.Element {
  const sys = rec.system;
  // 207 catalog rows have 0×0×0 battery enclosures — real data, rendered as
  // text, never "0 × 0 × 0 mm" (spec §2.6, plan D7).
  const batteryEnclosure =
    sys.batteryEnclosureHeightMm === 0 &&
    sys.batteryEnclosureWidthMm === 0 &&
    sys.batteryEnclosureDepthMm === 0
      ? "No battery cabinet"
      : dims(sys.batteryEnclosureHeightMm, sys.batteryEnclosureWidthMm, sys.batteryEnclosureDepthMm);
  return (
    <article className="border border-rim-hair rounded-sm p-4 space-y-3">
      <h3 className="font-mono text-xs text-ink-3 uppercase tracking-wider">{heading}</h3>
      <div>
        <p className="text-sm text-ink-bright">{sys.vendorDescription}</p>
        <p className="font-mono text-xs text-ink-3">{rec.genericSystemId}</p>
      </div>
      <DcPickPrice rec={rec} tone="configurator" detail />
      <dl className="space-y-1.5">
        <Row label="Surplus charging capacity" value={percent(rec.surplusChargingCapacity)} />
        <Row label="Surplus battery capacity" value={percent(rec.surplusBatteryCapacity)} />
        <Row
          label="Typical heat load"
          value={`${rec.typicalHeatLoadW.toLocaleString("en-US", { maximumFractionDigits: 1 })} W`}
        />
        <Row label="Footprint" value={`${(rec.footprintSqMm / 1_000_000).toFixed(2)} m²`} />
        <Row
          label="Battery capacity"
          value={`${sys.batteryCapacityAmpHours.toLocaleString("en-US", { maximumFractionDigits: 1 })} Ah`}
        />
        <Row label="Capacity rating basis" value={formatRatingBasis(rec.ratingBasis)} />
        <Row
          label="Charger enclosure"
          value={dims(sys.chargerEnclosureHeightMm, sys.chargerEnclosureWidthMm, sys.chargerEnclosureDepthMm)}
        />
        <Row label="Battery enclosure" value={batteryEnclosure} />
        <Row label="Input supply" value={inputSupplyLabel(sys.chargerInputSupply)} />
        <Row
          label="Input MCB"
          value={`${sys.chargerInputMcbPolesCount}P ${sys.chargerInputMcbPolesRating}A`}
        />
      </dl>
      {/* EBATT-306 send action — callback only, the card stays presentational. */}
      {onSend !== undefined && (
        <Button variant="secondary" onClick={() => onSend(rec, choice)}>
          Send to Design Studio
        </Button>
      )}
      {/* EBATT-336 Sprint 3 request-quotes action — mirrors onSend (callback only). */}
      {onRequestQuotes !== undefined && (
        <Button variant="secondary" onClick={() => onRequestQuotes(rec, choice)}>
          Request quotes for this DC system
        </Button>
      )}
    </article>
  );
}
