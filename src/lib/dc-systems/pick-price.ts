/**
 * OD-37 price-age rule and the read-time view of a stored pick (EBATT-709). Client-safe: type
 * imports only, so the PDF, the studio, the BOM and the AI record apply the rule the server applies.
 * From EBATT-709 sprint 6, market-recommend.ts (server-only) re-exports PRICE_AGE_MONTHS and
 * isPriceAged from here and holds no copy of its own.
 */
import type { DcRecommendedSystemPayload, DcRecommendOptionPayload } from "./types";

/** OD-37 (amends OD-15): a price whose vintage ended more than this many months ago is withheld, everywhere. */
export const PRICE_AGE_MONTHS = 24;

/** True from 1 Jan of (last vintage year + 3) UTC — i.e. more than 24 months
 *  after 31 Dec of the vintage's last year. Unparseable → true (cannot prove fresh). */
export function isPriceAged(dataVintage: string, now: Date): boolean {
  const match = /^(\d{4})(?:-(\d{4}))?$/.exec(dataVintage);
  if (match === null) return true;
  const lastYear = Number(match[2] ?? match[1]);
  return now.getTime() >= Date.UTC(lastYear + 1, PRICE_AGE_MONTHS, 1);
}

/** The pick as a priced payload, or null when it shows no price: a price-on-request pick, or a
 *  stored pick with no finite landed cost. With `asOf`, a stored pick whose vintage has aged since
 *  it was saved is also withheld (OD-37 at read time; the stored JSON is not rewritten). */
export function pricedPick(
  pick: DcRecommendOptionPayload,
  asOf?: Date,
): DcRecommendedSystemPayload | null {
  if ("priceOnRequest" in pick) return null;
  if (typeof pick.estimatedLandedCost !== "number" || !Number.isFinite(pick.estimatedLandedCost)) return null;
  if (asOf === undefined) return pick;
  // A pick stored before EBATT-645 can lack dataVintage at runtime; unparseable counts as aged.
  const vintage: unknown = pick.dataVintage;
  return isPriceAged(typeof vintage === "string" ? vintage : "", asOf) ? null : pick;
}

/** "Price on request · 2019-2020", or "Price on request" when the pick names no vintage. */
export function priceOnRequestText(pick: { dataVintage?: unknown }): string {
  const v = pick.dataVintage;
  return typeof v === "string" && v.length > 0 ? `Price on request · ${v}` : "Price on request";
}

/** The PDF's price field for one pick; `format` is the report's own number formatter. */
export function pickCostField(
  pick: DcRecommendOptionPayload,
  asOf: Date,
  format: (n: number) => string,
): { label: string; value: string } {
  const priced = pricedPick(pick, asOf);
  return priced === null
    ? { label: "Price", value: priceOnRequestText(pick) }
    : { label: "Indicative Landed Cost", value: `${format(priced.estimatedLandedCost)} ${priced.landedCostCurrency}` };
}
