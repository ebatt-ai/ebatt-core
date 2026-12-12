/**
 * Rack configuration engine contracts (EBATT-298).
 * Shared (client-safe): types the /api/v1/racks/optimize request/response.
 * The engine itself is server-only — see ../server/engine-rack-config.ts.
 */
import type { CabinetReviewStatus, CabinetRow } from "@/lib/cabinets/types";
import { parseTierDepthPositions } from "@/lib/cabinets/types";

/** A catalog open-frame rack row, decoded and validated for the engine. */
export interface RackFrameInput {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
  depthMm: number;
  tierCount: number;
  tierSpacingMm: number;
  /** Decoded tier_depth_positions — one entry per tier, values 1–2. */
  tierDepthPositions: number[];
  seismicRating: string | null;
  maxLoadPerTierKg: number;
  frameWeightKg: number;
  reviewStatus: CabinetReviewStatus;
}

/**
 * Decode a CabinetRow into a RackFrameInput.
 * Returns null (never throws) unless is_open_frame === 1 AND tier_count,
 * tier_spacing_mm, max_load_per_tier_kg, frame_weight_kg are present and
 * positive AND tier_depth_positions decodes via parseTierDepthPositions.
 * Deliberately does NOT filter on review_status (PRD §5: unreviewed data is
 * usable-but-badged; filtering would empty today's all-unreviewed catalog).
 */
export function rackFrameFromCabinetRow(row: CabinetRow): RackFrameInput | null {
  if (row.is_open_frame !== 1) return null;
  const tierDepthPositions = parseTierDepthPositions(row);
  if (
    tierDepthPositions === null ||
    row.tier_count === null || row.tier_count < 1 ||
    row.tier_spacing_mm === null || row.tier_spacing_mm <= 0 ||
    row.max_load_per_tier_kg === null || row.max_load_per_tier_kg <= 0 ||
    row.frame_weight_kg === null || row.frame_weight_kg <= 0
  ) {
    return null;
  }
  return {
    id: row.id,
    name: row.name,
    widthMm: row.width_mm,
    heightMm: row.height_mm,
    depthMm: row.depth_mm,
    tierCount: row.tier_count,
    tierSpacingMm: row.tier_spacing_mm,
    tierDepthPositions,
    seismicRating: row.seismic_rating,
    maxLoadPerTierKg: row.max_load_per_tier_kg,
    frameWeightKg: row.frame_weight_kg,
    reviewStatus: row.review_status,
  };
}

export interface RackBatterySpec {
  widthMm: number;
  depthMm: number;
  heightMm: number;
  /** Required — rack mode refuses null-weight batteries (plan P01 assumption). */
  weightKg: number;
  count: number;
}

export interface RackRoomSpec {
  lengthM: number;
  widthM: number;
  heightM: number;
}

/** Why a frame was pruned during enumeration. */
export type RackPruneReason =
  | "unit_width"        // not even one battery fits along the frame width
  | "row_depth"         // a tier's depth-rows don't fit the frame depth
  | "tier_ventilation"  // battery height + 152mm NEC 480 clearance > tier spacing
  | "tier_load"         // load derate leaves zero units per tier
  | "room_height"       // frame height + battery height > room height
  | "room_area"         // coarse footprint (incl. IEEE 484 working space) > room area
  | "seismic";          // rating below requirement, or unrated when one is given

export interface RackConfigScores {
  footprint: number;      // 0–1: theoretical-min battery area / used rack area
  accessibility: number;  // 0–1: 1 minus tier-height (service reach) penalty
  compliance: number;     // 0–1: mean of ventilation + headroom margin ratios
  seismic: number;        // 0–1: suitability vs requirement (§4.2 table)
  composite: number;      // 0–1: §4.3 weighting
}

export interface RackConfigCandidate {
  id: string;                     // "rack-config-1" (post-ranking, 1-based)
  frameId: string;                // catalog cabinets.id
  frameName: string;
  tierCount: number;
  tierSpacingMm: number;
  tierDepthPositions: number[];
  /** Batteries that fit along the frame width (fencepost formula, §5 S2). */
  unitsAlongLength: number;
  /** Per-tier battery capacity after load derate; length === tierCount. */
  perTierCapacity: number[];
  rackCapacity: number;           // sum of perTierCapacity
  racksNeeded: number;            // ceil(count / rackCapacity)
  totalCapacity: number;          // racksNeeded * rackCapacity
  unusedPositions: number;        // totalCapacity - count
  perTierLoadKg: number;          // max over tiers: capacity_t * weightKg
  totalWeightKg: number;          // count * weightKg + racksNeeded * frameWeightKg
  footprint: {
    rackWidthM: number;
    rackDepthM: number;
    totalAreaM2: number;          // racksNeeded * rack footprint (racks only)
  };
  /** Worst-case single-rack floor loading (kg/m²) incl. frame steel:
   *  min(rackCapacity, count) units + frame over one rack footprint.
   *  Indicative — structural verification by others. NOT a scoring axis. */
  floorLoadingKgM2: number;
  seismicRating: string | null;
  reviewStatus: CabinetReviewStatus;
  scores: RackConfigScores;
}

export interface RackEnumerationStats {
  framesConsidered: number;
  framesFeasible: number;
  pruned: Partial<Record<RackPruneReason, number>>;
}

export interface RackConfigResult {
  /** Ranked best-first: composite desc, racksNeeded asc, frameId asc. */
  candidates: RackConfigCandidate[];
  stats: RackEnumerationStats;
  requestedCount: number;
}
