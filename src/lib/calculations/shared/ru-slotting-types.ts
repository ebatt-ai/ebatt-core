/**
 * RU-slotting contracts (EBATT-582, DSC-P2; ADR-023; plan dsc-p2 rev 2.1 §1).
 * Client-safe plain data. The component input is the shipped PowerComponentInput
 * (src/lib/components/types.ts, "the DSC-P2 RU-slotting input"), never a second
 * camelCase shape (ADR-034). types.ts imports nothing, so this stays client-safe.
 */
import type { ComponentReviewStatus, ComponentType, PowerComponentInput } from "@/lib/components/types";

/** EIA-310 rack unit, mm. */
export const RU_MM = 44.45;

export interface EquipmentRackProfile {
  id: string; name: string; usableRu: number;
  widthMm: number; depthMm: number;      // depthMm = usable mounting depth
  heightMm: number;                      // usableRu*RU_MM + plinthMm + topMm = top of cabinet above floor (renderer)
  maxLoadKg: number; heatBudgetW: number | null;
  plinthMm: number; topMm: number;       // plinthMm = floor (or wall-mount underside) to RU 1 bottom
}

export const REDUNDANCIES = ["n", "n+1", "n+2"] as const;
export type Redundancy = (typeof REDUNDANCIES)[number];
export interface RuSlottingDemand {
  /** RU-occupying panels. Never rectifier_module / subrack: those enter via `derived`. */
  explicit: { componentId: string; quantity: number }[];
  derived?: { rectificationKw: number; voltageDc: number; redundancy: Redundancy;
              moduleComponentId: string; subrackComponentId: string };
}

/** House templates in canonical enumeration order. */
export const ELEVATION_TEMPLATE_IDS = ["telecom-standard", "substation-eye-level-meter", "compact-wall"] as const;
export type ElevationTemplateId = (typeof ELEVATION_TEMPLATE_IDS)[number];
export interface RuSlottingRules {
  templateIds?: ElevationTemplateId[];
  meterEyeLevelM?: number;               // default 1.6 (judgement)
}
export interface RuSlottingInput {
  profiles: EquipmentRackProfile[];      // house order, filtered by the request's profileIds
  components: PowerComponentInput[];     // resolved by the route (ids in demand)
  demand: RuSlottingDemand;
  rules?: RuSlottingRules;
  maxCandidates?: number;                // default 10, max 20 (judgement)
}

export interface RackSlot {
  startRu: number;                       // bottom-up RU numbering, 1..usableRu
  ruHeight: number;                      // whole RU occupied = Math.ceil(u_height)
  componentId: string; componentType: ComponentType;
  label: string;                         // = component name
  quantity: 1;
  modulesFitted?: number;                // subrack only
}

/** Canonical hard-prune order: the first failing reason is counted. Never reorder. */
export const RU_PRUNE_REASONS = ["ru_overflow", "depth", "load", "heat", "compat"] as const;
export type RuPruneReason = (typeof RU_PRUNE_REASONS)[number];
export interface RackDataGap { componentId: string; field: "weight_kg" | "depth_mm" | "heat_load_w" }

export interface RackElevation {
  id: string;                            // "elevation-1" best-first, assigned after sort + cap
  profileId: string; templateId: ElevationTemplateId;
  slots: RackSlot[];                     // sorted by startRu desc (top-down)
  usedRu: number; freeRu: number; totalWeightKg: number; totalHeatW: number;
  moduleCount: number; subrackCount: number; rectifierKwInstalled: number;
  scores: { heavyLow: number; meterErgonomics: number; contiguity: number; headroom: number; heatMargin: number; composite: number };
  reviewStatus: ComponentReviewStatus;   // worst of all used components: flagged > unreviewed > verified
  dataGaps: RackDataGap[];               // [] when every input the totals need was present
}
export interface RuSlottingResult {
  candidates: RackElevation[];
  stats: { evaluated: number; feasible: number; pruned: Partial<Record<RuPruneReason, number>> };
  demandResolved: { moduleCount: number; subrackCount: number; rectifierKwInstalled: number } | null;
}
