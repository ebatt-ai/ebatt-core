/**
 * Product registry contracts (EBATT-687, MT-P2-S1; ADR-046 decisions 1, 2, 5; OD-21, OD-22).
 * Owns every vocabulary migration 0097 leaves CHECK-free. Re-exported from @/generated/types (#646).
 */
import { COMPONENT_TYPES } from "@/lib/components/types";

/** Typed spec tables a product may point into (OD-21). */
export const SPEC_TABLES = ["batteries", "power_components", "cabinets", "dc_systems"] as const;
export type SpecTable = (typeof SPEC_TABLES)[number];

/** vendor_listings categories with no typed spec table yet (0040:27-29); products in them have no spec pointer. */
export const LISTING_ONLY_CATEGORIES = ["solar_pv", "inverter", "generator"] as const;

/** Category taxonomy v1 (ADR-046 open detail): component_type verbatim for power_components. */
export const PRODUCT_CATEGORIES = [
  "battery", "cabinet", "standard_system", ...COMPONENT_TYPES, ...LISTING_ONLY_CATEGORIES,
] as const;
export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

export const PRODUCT_VISIBILITIES = ["public", "org_private"] as const;
export type ProductVisibility = (typeof PRODUCT_VISIBILITIES)[number];

/** 02-DOMAIN-MODEL.md:56-61. A tier rises only through its named action (02 I8). */
export const TRUST_TIERS = ["T0", "T1", "T2", "T3"] as const;
export type TrustTier = (typeof TRUST_TIERS)[number];

export const BRAND_STATUSES = ["custodian", "claimed", "pending"] as const;   // pending: SPEC S-8
export type BrandStatus = (typeof BRAND_STATUSES)[number];

/** products.status (migration 0099). A pending product is org_private and T0 (SPEC S-1, S-3). */
export const PRODUCT_STATUSES = ["active", "pending"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

/**
 * Spec tables whose own list route is anonymous today: GET /api/v1/components and GET /api/v1/cabinets.
 * Batteries and dc_systems routes authenticate, so their products need a signed-in caller (SPEC S-5).
 */
export const ANON_READABLE_SPEC_TABLES: readonly SpecTable[] = ["power_components", "cabinets"];

/** Who is reading: never derived from the Host (src/lib/orgs/actor-context.ts:6-7). */
export interface ProductViewer {
  authenticated: boolean;
  /** The acting org (ActorContext.org.id); null when signed in without a membership. */
  orgId: string | null;
}

/** One registry row joined to its brand name, as D1 returns it. */
export interface ProductRow {
  id: string;
  brand_id: string | null;
  brand_name: string | null;
  model_number: string | null;
  category: string;
  name: string;
  spec_table: string | null;
  spec_id: string | null;
  visibility: string;
  owner_org_id: string | null;
  trust_tier: string;
  review_status: string | null;
  data_vintage: string | null;
  source_citation: string | null;
  status: string;
}

/** The API shape: ProductRow with its vocabularies narrowed. */
export interface ProductView
  extends Omit<ProductRow, "category" | "spec_table" | "visibility" | "trust_tier" | "status"> {
  category: ProductCategory;
  spec_table: SpecTable | null;
  visibility: ProductVisibility;
  trust_tier: TrustTier;
  status: ProductStatus;
}

function isOneOf<T extends string>(values: readonly T[], v: string | null): v is T {
  return v !== null && (values as readonly string[]).includes(v);
}

/** Narrow a row; null when a stored value is outside its vocabulary (the caller logs and drops it). */
export function toProductView(row: ProductRow): ProductView | null {
  const { category, spec_table: specTable, visibility, trust_tier: tier, status } = row;
  if (!isOneOf(PRODUCT_CATEGORIES, category) || !isOneOf(PRODUCT_VISIBILITIES, visibility)) return null;
  if (!isOneOf(TRUST_TIERS, tier) || !isOneOf(PRODUCT_STATUSES, status)) return null;
  if (specTable !== null && !isOneOf(SPEC_TABLES, specTable)) return null;
  return { ...row, category, spec_table: specTable, visibility, trust_tier: tier, status };
}
