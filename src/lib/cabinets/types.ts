/**
 * Cabinet row interface matching D1 schema (migrations 0008 + 0017 + 0061).
 * EBATT-010 Sprint 5, extended EBATT-058 Sprint 1, EBATT-297 Sprint 1.
 */

export type CabinetCategory = "telecom" | "substation" | "outdoor" | "rack_mount";

/**
 * The cabinet data-quality vocabulary. SINGLE SOURCE OF TRUTH: the array is the
 * declaration, and `CabinetReviewStatus`, the drawings `rackSchema.reviewStatus`
 * enum and the CSV `cabinetCsvRowSchema.review_status` enum all derive from it
 * (EBATT-431).
 *
 * NOT yet derived: `searchCabinetsQuerySchema.review_status` in
 * src/lib/cabinets/schemas.ts still hand-copies these three values. It is one of
 * four hand-copied vocabularies in that file (category, door type and mounting
 * type are the others), so it is a named follow-up rather than a partial fix —
 * spec EBATT-431 §1.3 and §10. Consequence: adding a value here does NOT widen
 * the cabinet-search filter, which will keep rejecting it until schemas.ts is
 * converted too.
 *
 * D1 does not constrain `cabinets.review_status` (migration 0061 is plain TEXT),
 * so the app layer is the only enforcement layer — the migration-0072 policy.
 * Adding or removing a value here is a deliberate act: it will redden
 * src/lib/cabinets/__tests__/review-status-ssot.test.ts, which is the point.
 */
export const CABINET_REVIEW_STATUSES = [
  "unreviewed",
  "verified",
  "flagged",
] as const;

export type CabinetReviewStatus = (typeof CABINET_REVIEW_STATUSES)[number];
export type CabinetDoorType = "single" | "double" | "front_access";
export type CabinetMountingType = "floor_standing" | "wall_mount" | "rack_mount";
export type CabinetDoorConfig = "single_front" | "double_front" | "front_rear" | "front_access";

export interface CabinetRow {
  id: string;
  name: string;
  category: CabinetCategory;
  width_mm: number;
  height_mm: number;
  depth_mm: number;
  wall_thickness_mm: number;
  door_type: CabinetDoorType;
  nema_rating: string | null;
  description: string | null;
  sort_order: number;
  created_at: string;
  // EBATT-058 additions
  compartments: number;
  divider_thickness_mm: number;
  manufacturer_id: string | null;
  ip_rating: string | null;
  weight_capacity_per_shelf_kg: number | null;
  max_total_load_kg: number | null;
  internal_width_mm: number | null;
  internal_depth_mm: number | null;
  internal_height_mm: number | null;
  plinth_height_mm: number;
  top_vent_height_mm: number;
  electronics_height_mm: number;
  door_config: CabinetDoorConfig;
  mounting_type: CabinetMountingType;

  // EBATT-297 rack fields (migration 0061). NULL on enclosed cabinets.
  /** SQLite integer boolean (0/1) — migration 0032 `is_default` precedent. */
  is_open_frame: number;
  tier_count: number | null;
  tier_spacing_mm: number | null;
  /** JSON int array, one entry per tier (battery positions in depth); length === tier_count. */
  tier_depth_positions: string | null;
  /** e.g. "UBC Zone 4", "IBC SDC D", "IEEE 693 Moderate". Free text, Zod-bounded. */
  seismic_rating: string | null;
  max_load_per_tier_kg: number | null;
  frame_material: string | null;
  frame_weight_kg: number | null;
  review_status: CabinetReviewStatus;
}

/**
 * Decode tier_depth_positions. Returns null (never throws) when the value is
 * absent, is not a JSON int array with values 1–2, or disagrees with
 * tier_count. Single shared decoder — the P02 engine must not re-implement.
 */
export function parseTierDepthPositions(
  row: Pick<CabinetRow, "tier_depth_positions" | "tier_count">,
): number[] | null {
  if (!row.tier_depth_positions) return null;
  try {
    const parsed: unknown = JSON.parse(row.tier_depth_positions);
    if (!Array.isArray(parsed)) return null;
    if (row.tier_count !== null && parsed.length !== row.tier_count) return null;
    if (!parsed.every((v) => Number.isInteger(v) && v >= 1 && v <= 2)) return null;
    return parsed as number[];
  } catch {
    return null;
  }
}

/** Category display labels for UI grouping. */
export const CABINET_CATEGORY_LABELS: Record<CabinetCategory, string> = {
  telecom: "Telecom",
  substation: "Substation",
  outdoor: "Outdoor",
  rack_mount: "Rack-Mount",
};

export const CABINET_CATEGORIES: CabinetCategory[] = [
  "telecom",
  "substation",
  "outdoor",
  "rack_mount",
];
