/**
 * Offer contracts (EBATT-689, MT-P2-S3; ADR-046 decision 3; ADR-052 decision 1).
 * An offer carries an organisation's commercial terms on a registry product and never changes
 * engineering values. Vocabularies mirror migration 0099's CHECK-free columns (SPEC §4.2).
 */
import { displayIncoterm, displayOriginCountry, isIncoterm, type Incoterm } from "@/lib/quotes/incoterms";
import { PRICE_CURRENCIES } from "@/lib/quotes/schemas";
import type { MembershipRole } from "@/lib/orgs/types";

/**
 * ISO 4217 codes an offer may carry: the vendor-listing set (quotes/schemas.ts:65), all exponent 2.
 * ISO 4217 minor units; the migration converts `price_amount × 100` through SQLite `ROUND`, half
 * away from zero on the IEEE-754 product, exact for amounts with two decimals or fewer
 * (Operator amendment A5).
 */
export const OFFER_CURRENCIES = PRICE_CURRENCIES;
export type OfferCurrency = (typeof OFFER_CURRENCIES)[number];
/** vendor_listings.price_type verbatim (0040:36-37). */
export const PRICE_BASES = ["unit", "per_kwh", "per_kw"] as const;
export type PriceBasis = (typeof PRICE_BASES)[number];
/** 02-DOMAIN-MODEL.md:47. */
export const OFFER_VISIBILITIES = ["public", "on_request", "price_list"] as const;
export type OfferVisibility = (typeof OFFER_VISIBILITIES)[number];
/** Listing status verbatim, plus withdrawn for an active listing marked unavailable (SPEC S-4). */
export const OFFER_STATUSES = ["pending", "active", "rejected", "withdrawn"] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];
export const OFFER_SOURCES = ["manual", "vendor_listing"] as const;
export type OfferSource = (typeof OFFER_SOURCES)[number];
/** C2 Distributor: "Offers on master products" (01-TENANT-ARCHETYPES.md:23; ADR-045). */
export const OFFER_CAPABILITY = "C2" as const;
/** Mirrors CATALOGUE_WRITE_ROLES (src/lib/dc-systems/publisher-upsert.ts:31, server-only). */
export const OFFER_WRITE_ROLES: readonly MembershipRole[] = ["owner", "admin"];

export interface OfferTerritory { country: string; region: string | null }

export interface OfferRow {
  id: string; org_id: string | null; org_name: string | null; product_id: string;
  own_sku: string | null; price_minor: number | null; currency: string; price_basis: string;
  moq: number; valid_from: string | null; valid_until: string | null;
  stock_qty: number | null; stock_as_of: string | null; lead_time_days: number | null;
  territories_json: string | null; visibility: string; status: string; source: string;
  incoterm: string | null; origin_country: string | null;
}

export interface OfferView
  extends Omit<OfferRow, "currency" | "price_basis" | "visibility" | "status" | "source" | "incoterm" | "territories_json"> {
  currency: OfferCurrency; price_basis: PriceBasis; visibility: OfferVisibility;
  status: OfferStatus; source: OfferSource; territories: OfferTerritory[] | null;
  /** Validated against INCOTERMS; NULL on a backfilled legacy row. */
  incoterm: Incoterm | null;
  origin_country: string | null;
  /** OD-6 labels, so the API states what a NULL renders as (offers have no UI yet). */
  incoterm_label: string;
  origin_country_label: string;
}

function isOneOf<T extends string>(values: readonly T[], v: string): v is T {
  return (values as readonly string[]).includes(v);
}

function parseTerritories(json: string | null): OfferTerritory[] | null {
  if (json === null) return null;
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? (value as OfferTerritory[]) : null;
  } catch {
    return null; // a malformed stored value is served as "no territories", never guessed
  }
}

/**
 * Narrow a row for `viewerOrgId`; null when a stored vocabulary is out of range (caller warns and drops).
 * SPEC S-11: another org's on_request price is withheld; stock_qty is served only with stock_as_of.
 */
export function toOfferView(row: OfferRow, viewerOrgId: string | null): OfferView | null {
  const {
    currency, price_basis: basis, visibility, status, source, territories_json: territories,
    incoterm: storedIncoterm, ...rest
  } = row;
  if (!isOneOf(OFFER_CURRENCIES, currency) || !isOneOf(PRICE_BASES, basis)) return null;
  if (!isOneOf(OFFER_VISIBILITIES, visibility) || !isOneOf(OFFER_STATUSES, status)) return null;
  if (!isOneOf(OFFER_SOURCES, source)) return null;
  // EBATT-805: NULL stays (a legacy row renders the OD-6 label); an out-of-vocabulary term drops it.
  const incoterm = storedIncoterm == null ? null : isIncoterm(storedIncoterm) ? storedIncoterm : undefined;
  if (incoterm === undefined) return null;
  const own = row.org_id !== null && row.org_id === viewerOrgId;
  return {
    ...rest, currency, price_basis: basis, visibility, status, source,
    price_minor: visibility === "on_request" && !own ? null : row.price_minor,
    stock_qty: row.stock_as_of === null ? null : row.stock_qty,
    territories: parseTerritories(territories),
    incoterm,
    origin_country: row.origin_country,
    incoterm_label: displayIncoterm(incoterm),
    origin_country_label: displayOriginCountry(row.origin_country),
  };
}
