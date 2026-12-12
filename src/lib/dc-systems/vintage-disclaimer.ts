/**
 * EBATT-678 §4.8 — copy that names the vintages of the rows actually shown.
 *
 * Client-safe by construction: no imports at all. It is consumed by the server
 * component `app/tools/dc-system-configurator/page.tsx` and by the client-only
 * PDF (`components/tools/DcSystemConfigReportPDF.tsx`), so it must stay inert
 * under both the Worker and the react-pdf renderer.
 *
 * #1880 (EBATT-698): `/trust` and the configureDcSystem tool description name
 * no fixed vintage; the tool tells the model to quote each served row's own.
 */

/** Page header sentence (server component, no rows in scope). Keeps the
 *  substrings "2019–2020 vintage" and "indicative" that the page probes assert
 *  (verify-dc-configurator-runtime, verify-dcsc-card-nav, verify-ebatt-463-…). */
export const DCSC_PAGE_VINTAGE_NOTICE =
  "Operator catalog data is 2019–2020 vintage; publisher systems show their own vintage on each result; all pricing is indicative.";

/** Said when no shown row names a vintage. */
export const NO_VINTAGE_PRICING_NOTE = "All catalog pricing is indicative.";

/** "2019-2020" → "2019–2020" (en dash, as the shipped copy prints it). */
const displayVintage = (v: string): string => v.replace("-", "–");

/** PDF pricing note from the rows the report shows. Two custodian rows return
 *  the shipped PRICING_DISCLAIMER text byte-for-byte. */
export function pricingDisclaimerFor(
  recs: readonly ({ dataVintage?: unknown } | null)[],
): string {
  const vintages = new Set<string>();
  for (const rec of recs) {
    // A snapshot saved before EBATT-645 can lack dataVintage at runtime, so read
    // it defensively even though the payload type says `string`.
    const v = rec?.dataVintage;
    if (typeof v === "string" && v.length > 0) vintages.add(v);
  }
  if (vintages.size === 0) return NO_VINTAGE_PRICING_NOTE;
  const joined = [...vintages].sort().map(displayVintage).join(" and ");
  return `Vendor catalog data is ${joined} vintage; all pricing is indicative.`;
}
