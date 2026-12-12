import React from "react";
import type { DcRecommendApiResult } from "@/lib/dc-systems/configurator-form";
import type { DcRecommendOptionPayload, DcRecommendedSystemPayload } from "@/lib/dc-systems/types";
import type { DcscQuoteChoice } from "@/hooks/useRequestQuote";
import type {
  DcSystemDisplayOutputs,
  DcSystemNumericOutputs,
} from "@/lib/calculations/shared/dc-system-types";
import type { DcSendChoice } from "@/lib/dc-systems/send-to-studio";
import { DcRecommendationOptions } from "./DcRecommendationOptions";
import { RecommendationCard, Row } from "./DcRecommendationCard";
import { pricedPick } from "@/lib/dc-systems/pick-price";
// EBATT-466 Sprint 2 — a VALUE import, unlike the type-only ones above. The
// module is client-safe by construction (reference-only-parameters.ts:4-9: it
// imports nothing from src/lib/calculations/server/), which is what keeps this
// panel out of `guard:worker`'s way.
import { DESIGN_AID_NOTE } from "@/lib/calculations/shared/reference-only-parameters";
// EBATT-765 — also a value import; dc-persistence.ts is client-safe (type-only
// imports, no `server-only`).
import { MOMENTARY_LOAD_NOTE } from "@/lib/dc-systems/dc-persistence";

/**
 * Recommendation cards + requirement panel (EBATT-305 Sprint 3, spec
 * §4.3/§2.4/§2.6) — section 3 of the wizard and the right-panel output list.
 * Pure presentational: values are rendered as-received from server output,
 * never recalculated client-side (spec §7 CPU-frugal/IP rule). The price
 * block is the phase-gate surface (§2.4) — copy implemented verbatim.
 * EBATT-729: the card itself lives in `DcRecommendationCard.tsx`.
 */
interface DcRecommendationCardsProps {
  result: DcRecommendApiResult;
  /** EBATT-306: per-card send action. Absent → no button (P03 render paths
   *  byte-identical). Merged cheapest-&-smallest card sends "cheapest". */
  onSend?: (rec: DcRecommendOptionPayload, choice: DcSendChoice) => void;
  /** EBATT-336 / EBATT-679: per-card and per-option request-quotes action; the
   *  options list calls it with "option". Absent → no button, mirroring onSend. */
  onRequestQuotes?: (rec: DcRecommendOptionPayload, choice: DcscQuoteChoice) => void;
}

interface DcRequirementPanelProps {
  /** EBATT-462 Sprint 4: the DISPLAY type — the nine numeric rows plus an
   *  optional `warnings` disclosure channel. Never DcSystemDemandResult, whose
   *  `warnings` is required (spec §5.0-F). */
  requirement: DcSystemDisplayOutputs;
  /** EBATT-765: the form holds a momentary row. Absent → no line (publisher preview). */
  momentaryLoadPresent?: boolean;
}

const NO_CANDIDATE_MESSAGE =
  "No catalog system meets this requirement — reduce margins or growth, or change voltage";

/** EBATT-678 A4: an empty result under a market filter says the market was
 *  filtered, so the buyer knows a location change may help. */
const NO_CANDIDATE_IN_MARKET_MESSAGE =
  "No catalog system offered for this delivery location meets this requirement — reduce margins or growth, change voltage, or choose another delivery location";

/** EBATT-709 §5.3a: `smallest` can stand alone at price on request, so the footnote names the
 *  missing cheapest pick rather than a comparison the cards cannot make. */
export const CHEAPEST_NEEDS_PRICE_NOTE =
  "No system that fits has a current catalogue price, so there is no cheapest pick.";

type CardSpec = { heading: string; rec: DcRecommendOptionPayload; choice: DcSendChoice };

function emptyMessage(deliveryCountry: string | null | undefined): string {
  return typeof deliveryCountry === "string" ? NO_CANDIDATE_IN_MARKET_MESSAGE : NO_CANDIDATE_MESSAGE;
}

/** Same catalog row can win both rankings → one merged card (plan D8).
 *  EBATT-306: the merged card sends "cheapest" (one system, documented tie).
 *  EBATT-678/709 A5: a heading says "priced" while the pick is drawn from
 *  priced rows and an unpriced option is listed; an unpriced Smallest never is. */
function buildCards(
  cheapest: DcRecommendedSystemPayload | null,
  smallest: DcRecommendOptionPayload | null,
  options: readonly DcRecommendOptionPayload[],
): CardSpec[] {
  const anyUnpriced = options.some((o) => "priceOnRequest" in o);
  const suffix = anyUnpriced ? " priced" : "";
  if (cheapest !== null && smallest !== null && cheapest.system.id === smallest.system.id) {
    return [{ heading: `Cheapest & smallest${suffix}`, rec: cheapest, choice: "cheapest" }];
  }
  const cards: CardSpec[] = [];
  if (cheapest !== null) cards.push({ heading: `Cheapest${suffix}`, rec: cheapest, choice: "cheapest" });
  if (smallest !== null) {
    const priced = pricedPick(smallest) !== null && anyUnpriced;
    cards.push({ heading: priced ? "Smallest priced" : "Smallest", rec: smallest, choice: "smallest" });
  }
  return cards;
}

export function DcRecommendationCards({
  result,
  onSend,
  onRequestQuotes,
}: DcRecommendationCardsProps): React.JSX.Element {
  const { cheapest, smallest, candidateCount, deliveryEstimated } = result.recommendation;
  if (candidateCount === 0) {
    return (
      <p className="text-sm text-ink-2">
        {emptyMessage(result.recommendation.deliveryCountry)}
      </p>
    );
  }
  const options = result.recommendation.options ?? [];
  const cards = buildCards(cheapest, smallest, options);
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-sm text-ink-2">
          {candidateCount} matching catalog system{candidateCount === 1 ? "" : "s"}
        </p>
        <p className="text-xs text-ink-3">
          {cheapest === null && smallest === null
            ? "No current catalogue price — each system that fits is price on request."
            : cheapest === null ? CHEAPEST_NEEDS_PRICE_NOTE
            : deliveryEstimated ? "Delivery cost factors are included in landed costs — estimate by region."
            : "List-price comparison — no delivery estimate."}
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {cards.map((card) => (
          <RecommendationCard
            key={card.heading}
            heading={card.heading}
            rec={card.rec}
            choice={card.choice}
            onSend={onSend}
            onRequestQuotes={onRequestQuotes}
          />
        ))}
      </div>
      <DcRecommendationOptions options={options} noPricedCandidate={cheapest === null} onRequestQuotes={onRequestQuotes} />
    </div>
  );
}

/** Right-panel requirement rows: display order per spec §3 journey (results
 *  first, factors last); factors unitless to 4 significant figures, the rest
 *  1-dp locale strings (plan D10 — formatting only, no math). */
const REQUIREMENT_ROWS: { key: keyof DcSystemNumericOutputs; label: string; unit: string | null }[] = [
  { key: "totalLoadWatts", label: "Total load", unit: "W" },
  { key: "totalEnergyDemandWh", label: "Total energy demand", unit: "Wh" },
  { key: "designEnergyDemandWh", label: "Design energy demand", unit: "Wh" },
  { key: "optimumBatteryCapacityAh", label: "Optimum battery capacity", unit: "Ah" },
  { key: "continuousLoadCurrentA", label: "Continuous load current", unit: "A" },
  { key: "optimumChargerContinuousRatingA", label: "Optimum charger rating", unit: "A" },
  { key: "batteryAgingFactor", label: "Battery aging factor", unit: null },
  { key: "capacityRatingFactor", label: "Capacity rating factor", unit: null },
  { key: "batteryTemperatureCorrectionFactor", label: "Temperature correction factor", unit: null },
];

function formatOutput(value: number, unit: string | null): string {
  return unit === null
    ? value.toPrecision(4)
    : `${value.toLocaleString("en-US", { maximumFractionDigits: 1 })} ${unit}`;
}

export function DcRequirementPanel({
  requirement,
  momentaryLoadPresent = false,
}: DcRequirementPanelProps): React.JSX.Element {
  // EBATT-462 Sprint 4 — the engine ALWAYS returns an array (DcSystemDemandResult),
  // but the display type makes it optional (spec §5.0-F), so normalise once here.
  const warnings = requirement.warnings ?? [];
  return (
    <>
      <dl className="space-y-1.5">
        {REQUIREMENT_ROWS.map(({ key, label, unit }) => (
          <Row key={key} label={label} value={formatOutput(requirement[key], unit)} />
        ))}
      </dl>
      {/* EBATT-466 Sprint 2 / ADR-017 (e), owner 2026-09-02 — STATIC: always
       *  rendered, input-independent, and NOT routed through the conditional
       *  channel below. The two are different mechanisms and the sibling item's
       *  coordination note (just below) asked for exactly this: whichever landed
       *  second renders BOTH. Qualifies the optimum battery capacity row above;
       *  it never hides it.
       *  Deliberately carries NO `role="note"`: that role belongs to the
       *  conditional block below, whose own suite asserts the role is absent
       *  when there is nothing to warn about
       *  (dcsc-temperature-warning.test.tsx case 11). Referenced by SYMBOL, never
       *  pasted — a retyped sentence is the drift this spec exists to stop. */}
      <p data-testid="dc-capacity-design-aid" className="mt-3 text-xs text-ink-3">
        {DESIGN_AID_NOTE}
      </p>
      {/* EBATT-765 (ruling I, #701) — conditional on the form holding a momentary
       *  row. No role="note": that role belongs to the warnings block below
       *  (dcsc-temperature-warning.test.tsx case 11). Referenced by SYMBOL. */}
      {momentaryLoadPresent && (
        <p data-testid="dc-momentary-energy-only" className="mt-2 text-xs text-ink-3">
          {MOMENTARY_LOAD_NOTE}
        </p>
      )}
      {/* EBATT-462 Sprint 4 — conditional, input-dependent disclosure: rendered
       *  only when the engine emitted a notice (currently the sub-floor
       *  temperature clamp below IEEE 485-2020 Table 1's 4.4 °C).
       *  What it is NOT: a replacement for any row above. The temperature
       *  correction factor still renders its own value; this QUALIFIES that
       *  number, it never hides it (spec case 12).
       *  Coordination note (spec §9): sibling item A06 adds its own disclosure to
       *  this panel. Whichever of A02/A06 lands second must render BOTH, not
       *  replace the first. */}
      {warnings.length > 0 && (
        <div
          role="note"
          data-testid="dc-requirement-warnings"
          className="mt-3 p-3 rounded border border-warn/30 bg-warn/10 text-sm text-ink-2 space-y-1"
        >
          {warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </div>
      )}
    </>
  );
}
