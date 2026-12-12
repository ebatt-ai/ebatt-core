/**
 * EBATT-678 §4.8 — the saved DCSC snapshot as one PROJECT RECORD line.
 *
 * Extracted from `project-record.ts` only because that file would otherwise
 * cross the 300-line cap (`quality-gates.md`); the plan's fallback names this
 * exact module. Pure, self-contained: it duplicates the two-line `asObject` /
 * `finiteNumber` helpers rather than importing `project-record.ts`, which avoids
 * a cycle back into the module that consumes it.
 */
import { isPriceAged } from "@/lib/dc-systems/pick-price";

/** One system of the saved DCSC snapshot, read defensively: the column is JSON. */
export interface DcSystemHeldPick {
  vendorDescription: string;
  genericSystemId: string;
  publisherName: string | null;
  dataVintage: string | null;
  reviewStatus: string | null;
  estimatedLandedCost: number | null;
  landedCostCurrency: string | null;
}

export interface DcSystemHeld { cheapest: DcSystemHeldPick | null; smallest: DcSystemHeldPick | null }

function asObject(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function finite(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Publisher-written text enters the never-trimmed AI preamble: keep it to one line. */
const MAX_DC_TEXT = 120;

/** A non-empty string, whitespace runs collapsed and clipped; else null. */
function recordText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim().slice(0, MAX_DC_TEXT);
  return s.length > 0 ? s : null;
}

/** One saved pick, kept only when it names its vendor and generic id. */
function dcPick(v: unknown, now: Date): DcSystemHeldPick | null {
  const o = asObject(v);
  const s = asObject(o.system);
  const vendorDescription = recordText(s.vendorDescription);
  const genericSystemId = recordText(o.genericSystemId);
  if (!vendorDescription || !genericSystemId) return null;
  const dataVintage = recordText(o.dataVintage);
  // OD-37 at read time: a stored price whose vintage has since aged is withheld. A pick stored
  // before EBATT-645 can lack dataVintage at runtime, and unparseable counts as aged.
  const withheld = o.priceOnRequest === true || isPriceAged(dataVintage ?? "", now);
  return {
    vendorDescription,
    genericSystemId,
    publisherName: recordText(o.publisherName),
    dataVintage,
    reviewStatus: recordText(o.reviewStatus),
    estimatedLandedCost: withheld ? null : finite(o.estimatedLandedCost),
    landedCostCurrency: withheld ? null : recordText(o.landedCostCurrency),
  };
}

/** The saved `dcSystemResult` as a record value, or null when neither pick is held. */
export function readDcSystem(v: unknown, now: Date = new Date()): DcSystemHeld | null {
  const dc = asObject(v);
  const cheapest = dcPick(dc.cheapest, now);
  const smallest = dcPick(dc.smallest, now);
  return cheapest || smallest ? { cheapest, smallest } : null;
}

/** "Eltek Flatpack2 48V (48V.100A.400Ah), publisher eBatt.ai, data vintage 2019-2020, review unreviewed, indicative 12,345 USD" — or ", price on request" when the price is withheld. */
function dcPickText(p: DcSystemHeldPick): string {
  const cost = p.estimatedLandedCost == null || p.landedCostCurrency == null
    ? ", price on request" : `, indicative ${p.estimatedLandedCost.toLocaleString("en-US", { maximumFractionDigits: 0 })} ${p.landedCostCurrency}`;
  return `${p.vendorDescription} (${p.genericSystemId})${p.publisherName ? `, publisher ${p.publisherName}` : ""}` +
    `${p.dataVintage ? `, data vintage ${p.dataVintage}` : ""}${p.reviewStatus ? `, review ${p.reviewStatus}` : ""}${cost}`;
}

/** One line for the saved DC system; a shared vendor and id print one pick. */
export function dcSystemLine(d: DcSystemHeld): string {
  const { cheapest, smallest } = d;
  if (cheapest && smallest && cheapest.genericSystemId === smallest.genericSystemId &&
      cheapest.vendorDescription === smallest.vendorDescription) {
    return `cheapest and smallest ${dcPickText(cheapest)}`;
  }
  return [cheapest ? `cheapest ${dcPickText(cheapest)}` : null, smallest ? `smallest ${dcPickText(smallest)}` : null]
    .filter((s): s is string => s !== null).join("; ");
}
