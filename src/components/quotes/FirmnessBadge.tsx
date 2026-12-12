/**
 * Read-time firmness badge for the buyer quote page (EBATT-666 Sprint 4, spec §4.7).
 * Its inputs are `QuoteView.firmness` / `QuoteView.firmnessReasons`, which the read recomputes;
 * the stored cache column is never read here. Labels are imported, never declared.
 */
import type { Firmness, FirmnessReason } from "@/lib/quotes/quote-types";
import {
  FIRMNESS_REASON_LABELS,
  FIRM_PRICE_LABEL,
  INDICATIVE_PRICE_LABEL,
} from "@/lib/quotes/labels";

export default function FirmnessBadge(
  { firmness, reasons }: { firmness: Firmness; reasons: FirmnessReason[] },
): React.ReactElement {
  if (firmness === "firm") {
    return <span className="rounded bg-emerald-900/40 px-2 py-1 text-xs font-medium text-emerald-300">{FIRM_PRICE_LABEL}</span>;
  }
  return (
    <div className="text-xs text-amber-300">
      <span className="rounded bg-amber-900/40 px-2 py-1 font-medium">{INDICATIVE_PRICE_LABEL}</span>
      <ul className="mt-1 list-disc pl-5">{reasons.map((reason) => <li key={reason}>{FIRMNESS_REASON_LABELS[reason]}</li>)}</ul>
    </div>
  );
}
