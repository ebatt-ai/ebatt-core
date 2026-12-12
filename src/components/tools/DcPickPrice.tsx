/**
 * EBATT-709 — the price line of one DC pick: amount, currency and INDICATIVE pill when priced; the
 * price-on-request pill (and note) otherwise. Never prints a number, conversion, delivery factor or
 * landed cost for an unpriced pick. `asOf` applies OD-37 at read time and is passed only by readers
 * of a STORED pick (the studio); live server results are rendered as received.
 */
import React from "react";
import { Pill } from "@/components/ui/Pill";
import { pricedPick, priceOnRequestText } from "@/lib/dc-systems/pick-price";
import type { DcRecommendOptionPayload } from "@/lib/dc-systems/types";
import { PRICE_ON_REQUEST_NOTE } from "./DcRecommendationOptions";

const TONES = {
  configurator: {
    amount: "font-mono tabular-nums text-ink-bright text-lg",
    unit: "font-mono text-xs text-ink-3",
    note: "text-xs text-ink-3",
  },
  studio: {
    amount: "font-mono tabular-nums text-slate-200",
    unit: "font-mono text-xs text-slate-500",
    note: "text-xs text-slate-500",
  },
} as const;

export interface DcPickPriceProps {
  rec: DcRecommendOptionPayload;
  tone: keyof typeof TONES;
  /** Configurator card: also the vintage / conversion / delivery sentence (priced) or the note (unpriced). */
  detail?: boolean;
  asOf?: Date;
}

export function DcPickPrice({ rec, tone, detail = false, asOf }: DcPickPriceProps): React.JSX.Element {
  const t = TONES[tone];
  const priced = pricedPick(rec, asOf);
  if (priced === null) {
    return (
      <div className="space-y-1">
        <Pill status="idle" label={priceOnRequestText(rec)} />
        {detail && (
          <p className={t.note}>
            {PRICE_ON_REQUEST_NOTE} Review status: {rec.reviewStatus}.
          </p>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="flex items-baseline gap-2">
        <span className={t.amount}>
          {priced.estimatedLandedCost.toLocaleString("en-US", { maximumFractionDigits: 0 })}
        </span>
        <span className={t.unit}>{priced.landedCostCurrency}</span>
        <Pill status="warn" label={`INDICATIVE · ${priced.dataVintage}`} />
      </div>
      {detail && (
        <p className={t.note}>
          {priced.dataVintage} catalog pricing — indicative only, not a quote. Review
          status: {priced.reviewStatus}. Currency conversion ×{priced.landedCostCurrencyConversion};
          delivery factor ×{priced.deliveryCostFactor}.
        </p>
      )}
    </>
  );
}
