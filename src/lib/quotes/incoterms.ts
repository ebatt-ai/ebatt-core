/**
 * Incoterms 2020 and the OD-6 display labels for a vendor that stated no term (EBATT-805).
 * Single declaration: both the reply schema (src/lib/quotes/response-schemas.ts) and the offers
 * schema (src/lib/products/schemas.ts) import these, so the two surfaces cannot drift.
 */

/** The eleven Incoterms 2020 codes: any mode, then sea and inland waterway. */
export const INCOTERMS = [
  "EXW",
  "FCA",
  "CPT",
  "CIP",
  "DAP",
  "DPU",
  "DDP",
  "FAS",
  "FOB",
  "CFR",
  "CIF",
] as const;

export type Incoterm = (typeof INCOTERMS)[number];

/** ISO 3166-1 alpha-2, upper case — the shape offers' territories already use. */
export const ORIGIN_COUNTRY_PATTERN = /^[A-Z]{2}$/;

/** OD-6: a NULL incoterm is rendered as an assumption, never stored as if the vendor stated it. */
export const ASSUMED_INCOTERM_LABEL = "FOB (assumed)";

/** OD-6: a NULL origin is rendered as unknown, never as an invented country. */
export const UNKNOWN_ORIGIN_LABEL = "unknown";

export function isIncoterm(value: string): value is Incoterm {
  return (INCOTERMS as readonly string[]).includes(value);
}

/** The stored term, or the OD-6 assumed label for a legacy row. */
export function displayIncoterm(value: string | null | undefined): string {
  return value ?? ASSUMED_INCOTERM_LABEL;
}

/** The stored ISO code, or the OD-6 unknown label for a legacy row. */
export function displayOriginCountry(value: string | null | undefined): string {
  return value ?? UNKNOWN_ORIGIN_LABEL;
}
