/**
 * dc_systems catalog row contracts + row→engine mapper (EBATT-304 Sprint 1;
 * owner/brand/version/status columns added by migration 0090, EBATT-670).
 * Client-safe: plain data plumbing only — no `server-only`, no proprietary
 * numerics (spec §2.5). The engine input contract lives in
 * src/lib/calculations/shared/dc-system-types.ts (P01, frozen); this module
 * maps D1 rows (migration 0063 + 0090) onto it at the route boundary.
 */
import type {
  DcCatalogSystemInput,
  DcRecommendedSystem,
} from "@/lib/calculations/shared/dc-system-types";

export type DcSystemReviewStatus = "unreviewed" | "verified" | "flagged";
export const DC_SYSTEM_REVIEW_STATUSES: DcSystemReviewStatus[] = [
  "unreviewed",
  "verified",
  "flagged",
];

/** Lifecycle of a dc_systems row (ADR-054 rule 2, 08 §3.1). Only "published"
 *  is recommended; `pending_review`/`superseded` are written by MT_C1_S2 and
 *  `withdrawn` by MT_C1_S3. */
export const DC_SYSTEM_STATUSES = [
  "draft",
  "pending_review",
  "published",
  "superseded",
  "withdrawn",
] as const;
export type DcSystemStatus = (typeof DC_SYSTEM_STATUSES)[number];

/** The 0063 columns exactly (EBATT-304). The CSV/insert contract derives from
 *  this. snake_case mirrors the Django System model (models.py L23–47) + the
 *  FR-402 gate columns. */
export interface DcSystemBaseRow {
  id: number;
  battery_voltage: number;
  charger_amps: number;
  battery_capacity_amp_hours: number;
  charger_enclosure_height_mm: number;
  charger_enclosure_width_mm: number;
  charger_enclosure_depth_mm: number;
  charger_enclosure_description: string;
  battery_enclosure_height_mm: number;
  battery_enclosure_width_mm: number;
  battery_enclosure_depth_mm: number;
  battery_enclosure_description: string;
  charger_input_supply: number;
  charger_input_mcb_poles_count: number;
  charger_input_mcb_poles_rating: number;
  vendor_description: string;
  country_of_origin: string;
  /** Combined "lat, lng" string, faithful to Django CharField(40) and the CSV. */
  origin_lat_lng: string;
  total_price: number;
  currency_type: string;
  review_status: DcSystemReviewStatus;
  data_vintage: string;
  created_at: string;
}

/** OD-39 (EBATT-725, migration 0105): the basis of battery_capacity_amp_hours. NULL = not stated. */
export interface DcRatingBasisColumns {
  capacity_rate_hours: number | null;
  end_cell_voltage: number | null;
  capacity_ref_temp_c: number | null;
}

/** Payload form, present only when all three are stated. Member names match the IEEE 485
 *  result's capacityRatingBasis (MT_DV_S8) so MT_DV_S10 compares like with like. */
export interface DcRatingBasis {
  rateHours: number;
  endCellVoltage: number;
  refTempC: number;
}

/** One dc_systems row as D1 returns it after migration 0090 (EBATT-670): the
 *  0063 columns plus owner, brand, version, lifecycle and owner-data columns. */
export interface DcSystemRow extends DcSystemBaseRow, Partial<DcRatingBasisColumns> {
  publisher_org_id: string | null;
  manufacturer_id: number | null;
  /** Publisher SKU. Custodian rows carry `EBATT-DCSC-<id>` since migration 0104 and the custodian
   *  import diffs on it, so a code is never NULL for a row a writer can touch (EBATT-717). */
  system_code: string | null;
  version: number;
  status: DcSystemStatus;
  published_at: string | null;
  /** id of the newer row that replaces this one (MT_C1_S2 writes it). */
  superseded_by: number | null;
  weight_kg: number | null;
  heat_output_w: number | null;
  battery_chemistry: string | null;
  battery_model: string | null;
  charger_model: string | null;
  /** JSON array of ISO 3166-1 alpha-2 codes; NULL = not stated. */
  market_countries: string | null;
  price_minor: number | null;
  /** Row fingerprint (migration 0092): starts at 1, a trigger adds 1 on every UPDATE that
   *  changes any other column. The review queue checks it inside its batch (EBATT-676). */
  row_version: number;
  /** Newest catalogue_reviews id for this row (migration 0105). Optional, like the three basis
   *  columns, so row literals built before 0105 (tests, stored payload rows) still type-check;
   *  D1 returns all four on every row after 0105. */
  last_review_id?: number | null;
}

/** prefilterCandidateDcSystems' row: the dc_systems row plus its publisher org
 *  name (inner join) and brand name (left join; NULL when no manufacturers row
 *  matches). Sprint 2 of EBATT-670 consumes it. */
export interface DcSystemCandidateRow extends DcSystemRow {
  publisher_name: string;
  brand_name: string | null;
}

/** The §2.1 format contract: `"1.342051, 103.942513"`-style combined strings.
 *  All 2,183 seeded origins match; anything else is malformed. */
const ORIGIN_LAT_LNG_PATTERN = /^(-?\d+\.\d+),\s*(-?\d+\.\d+)$/;

/** Parse "1.342051, 103.942513" → numbers. Returns null (never throws) on
 *  malformed input — callers exclude such rows and count them. */
export function parseOriginLatLng(
  value: string,
): { latitudeDeg: number; longitudeDeg: number } | null {
  const match = ORIGIN_LAT_LNG_PATTERN.exec(value);
  if (match === null) return null;
  return { latitudeDeg: Number(match[1]), longitudeDeg: Number(match[2]) };
}

/** D1 row → engine input (dc-system-types.ts L59–81). Returns null when
 *  origin_lat_lng does not parse — the engine takes numbers only. */
export function mapDcSystemRowToCatalogInput(
  row: DcSystemBaseRow,
): DcCatalogSystemInput | null {
  const origin = parseOriginLatLng(row.origin_lat_lng);
  if (origin === null) return null;
  return {
    id: row.id,
    batteryVoltage: row.battery_voltage,
    chargerAmps: row.charger_amps,
    batteryCapacityAmpHours: row.battery_capacity_amp_hours,
    chargerEnclosureHeightMm: row.charger_enclosure_height_mm,
    chargerEnclosureWidthMm: row.charger_enclosure_width_mm,
    chargerEnclosureDepthMm: row.charger_enclosure_depth_mm,
    chargerEnclosureDescription: row.charger_enclosure_description,
    batteryEnclosureHeightMm: row.battery_enclosure_height_mm,
    batteryEnclosureWidthMm: row.battery_enclosure_width_mm,
    batteryEnclosureDepthMm: row.battery_enclosure_depth_mm,
    batteryEnclosureDescription: row.battery_enclosure_description,
    chargerInputSupply: row.charger_input_supply,
    chargerInputMcbPolesCount: row.charger_input_mcb_poles_count,
    chargerInputMcbPolesRating: row.charger_input_mcb_poles_rating,
    vendorDescription: row.vendor_description,
    countryOfOrigin: row.country_of_origin,
    originLatitudeDeg: origin.latitudeDeg,
    originLongitudeDeg: origin.longitudeDeg,
    totalPrice: row.total_price,
    currencyType: row.currency_type,
  };
}

/** The three columns as a payload object, or null unless all three are numbers. */
export function ratingBasisOf(row: Partial<DcRatingBasisColumns>): DcRatingBasis | null {
  const { capacity_rate_hours: h, end_cell_voltage: v, capacity_ref_temp_c: t } = row;
  if (typeof h !== "number" || typeof v !== "number" || typeof t !== "number") return null;
  return { rateHours: h, endCellVoltage: v, refTempC: t };
}

/** Defined here per spec §4.6 — DcRecommendedSystem (dc-system-types.ts
 *  L92–103) decorated with the FR-402 gate fields, looked up from the D1 row
 *  by system.id (Sprint 6 route). */
export interface DcRecommendedSystemPayload extends DcRecommendedSystem {
  reviewStatus: DcSystemReviewStatus;
  dataVintage: string;
  priceIndicative: true; // hard-wired — every price surface shows the flag
  /** Owner org of the row (ADR-054). Absent on payloads saved before EBATT-670. */
  publisherOrgId?: string;
  publisherName?: string;
  /** Brand (manufacturers.name); null when the row has no brand link. */
  brandName?: string | null;
  /** dc_systems.version of the recommended row. */
  systemVersion?: number;
  /** OD-39 basis of the row's Ah figure; null when not fully stated. Absent on payloads saved
   *  before EBATT-725. DcPriceOnRequestOptionPayload inherits it. */
  ratingBasis?: DcRatingBasis | null;
}

/** Price-bearing keys of DcRecommendedSystem / DcRecommendedSystemPayload. */
export type DcPriceKey =
  | "estimatedLandedCost"
  | "landedCostCurrency"
  | "landedCostCurrencyConversion"
  | "deliveryCostFactor"
  | "priceIndicative";

/** An option whose price is withheld (OD-15): no price key exists, at either
 *  level — the catalogue system omits totalPrice and currencyType too. */
export interface DcPriceOnRequestOptionPayload
  extends Omit<DcRecommendedSystemPayload, DcPriceKey | "system"> {
  system: Omit<DcCatalogSystemInput, "totalPrice" | "currencyType">;
  priceOnRequest: true;
}

/** One entry of recommendation.options. Narrow with `"priceOnRequest" in o`. */
export type DcRecommendOptionPayload = DcRecommendedSystemPayload | DcPriceOnRequestOptionPayload;
