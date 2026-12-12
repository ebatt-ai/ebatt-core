/**
 * Sector preset domain model (EBATT-253 / P05, Sprint 1).
 *
 * A sector preset is a named optimisation profile: a scoring-weight triple plus
 * clearance / cabinet-category defaults. It lets the design studio swap the
 * hard-coded `0.4/0.3/0.3` scoring weights for sector-aware tradeoffs
 * (telecom/data-center optimise for footprint; industrial/utility optimise for
 * maintenance access) before sending them to the optimize engine.
 *
 * Pure module — no React, no Three.js, no client wiring. The engine's
 * `normalizeWeights` (scoring.ts) handles normalisation, so weights here are
 * authored unnormalised.
 */
import type { LayoutScores } from "./types";
// Type-only import: `ClearancePresetKey` lives in a `"use client"` component
// module. `import type` is erased at compile time, so no client runtime is
// pulled into this pure lib bundle.
import type { ClearancePresetKey } from "@/app/room-layout-3d/DesignFormPanel";
import type { CabinetCategory } from "@/lib/cabinets/types";
import type { ApplicationCategory } from "@/lib/project-context/types";

export type SectorPresetId =
  | "telecom"
  | "data_center"
  | "industrial"
  | "utility"
  | "balanced"
  | "custom";

/** The three scoring weights an optimisation profile carries. */
export type SectorWeights = Pick<
  LayoutScores,
  "spaceUtilization" | "accessibility" | "compliance"
>;

/** A named optimisation profile: weights + clearance/category defaults. */
export interface SectorPreset {
  id: SectorPresetId;
  label: string;
  /** Scoring weights (unnormalised — the engine's normalizeWeights handles the rest). */
  weights: SectorWeights;
  /** Existing CLEARANCE_PRESETS key this preset selects. */
  clearancePresetKey: ClearancePresetKey;
  /** Cabinet-category hint for CabinetPickerModal (null = no filter). */
  cabinetCategory: CabinetCategory | null;
  /** True for non-balanced engineering profiles printed on drawings. */
  requiresSignOff: boolean;
}

export const SECTOR_PRESETS: Record<SectorPresetId, SectorPreset> = {
  telecom: {
    id: "telecom",
    label: "Telecom",
    weights: { spaceUtilization: 0.5, accessibility: 0.2, compliance: 0.3 },
    clearancePresetKey: "telecom_indoor",
    cabinetCategory: "telecom",
    requiresSignOff: true,
  },
  data_center: {
    id: "data_center",
    label: "Data Center",
    weights: { spaceUtilization: 0.5, accessibility: 0.2, compliance: 0.3 },
    clearancePresetKey: "data_centre",
    cabinetCategory: "rack_mount",
    requiresSignOff: true,
  },
  industrial: {
    id: "industrial",
    label: "Industrial / Utility",
    weights: { spaceUtilization: 0.25, accessibility: 0.45, compliance: 0.3 },
    clearancePresetKey: "utility_standard",
    cabinetCategory: "substation",
    requiresSignOff: true,
  },
  utility: {
    id: "utility",
    label: "Utility Substation",
    weights: { spaceUtilization: 0.25, accessibility: 0.45, compliance: 0.3 },
    clearancePresetKey: "utility_standard",
    cabinetCategory: "substation",
    requiresSignOff: true,
  },
  balanced: {
    id: "balanced",
    label: "Balanced",
    weights: { spaceUtilization: 0.4, accessibility: 0.3, compliance: 0.3 },
    clearancePresetKey: "custom",
    cabinetCategory: null,
    requiresSignOff: false,
  },
  custom: {
    id: "custom",
    label: "Custom",
    weights: { spaceUtilization: 0.4, accessibility: 0.3, compliance: 0.3 },
    clearancePresetKey: "custom",
    cabinetCategory: null,
    requiresSignOff: true,
  },
};

/**
 * Default preset derived from the project application category.
 *
 * There is no `industrial`/`utility` application category, so `substation`
 * routes to the `industrial` profile. Everything without a footprint/access
 * lean (`off_grid | ups | hybrid | other | null`) falls back to `balanced`.
 */
export function defaultPresetForApplication(
  app: ApplicationCategory | null,
): SectorPresetId {
  switch (app) {
    case "telecom":
      return "telecom";
    case "data_center":
      return "data_center";
    case "substation":
      return "industrial";
    default:
      return "balanced";
  }
}

/**
 * Resolve the weights to send to the optimize API.
 *
 * For `"custom"`, caller-supplied sliders win over the preset's placeholder
 * weights (any subset is honoured, with the preset value as the fallback for
 * omitted axes); for every other preset the preset's own weights are returned.
 */
export function resolveWeights(
  id: SectorPresetId,
  custom?: Partial<SectorWeights>,
): SectorWeights {
  const base = SECTOR_PRESETS[id].weights;
  if (id === "custom" && custom) {
    return {
      spaceUtilization: custom.spaceUtilization ?? base.spaceUtilization,
      accessibility: custom.accessibility ?? base.accessibility,
      compliance: custom.compliance ?? base.compliance,
    };
  }
  return { ...base };
}
