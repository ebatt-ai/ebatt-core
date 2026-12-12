/**
 * Chemistry-based default battery dimensions for user-uploaded batteries
 * that lack physical measurements (common when AI extraction fails to
 * extract dimensions from PDF datasheets).
 *
 * Values derived from EverExceed catalog data and industry-standard form factors.
 * Used by user-battery-bridge.ts when dimension fields are null.
 */
import type { BatteryChemistry } from "./schemas";

interface DefaultDimensions {
  length_mm: number;
  width_mm: number;
  height_mm: number;
}

/** Default dimensions by chemistry. Conservative midrange values. */
const CHEMISTRY_DEFAULTS: Record<BatteryChemistry, DefaultDimensions> = {
  VRLA: { length_mm: 522, width_mm: 238, height_mm: 218 },
  VLA: { length_mm: 210, width_mm: 175, height_mm: 330 },
  LiFePO4: { length_mm: 280, width_mm: 168, height_mm: 210 },
  NiCd: { length_mm: 350, width_mm: 170, height_mm: 250 },
};

/** Fallback when chemistry is unknown or not in the map. */
const UNIVERSAL_DEFAULT: DefaultDimensions = {
  length_mm: 400,
  width_mm: 200,
  height_mm: 250,
};

/**
 * Returns default dimensions for a battery chemistry.
 * Used when user-uploaded batteries have null dimension fields.
 */
export function getDefaultDimensions(chemistry: BatteryChemistry | null): DefaultDimensions {
  if (!chemistry) return UNIVERSAL_DEFAULT;
  return CHEMISTRY_DEFAULTS[chemistry] ?? UNIVERSAL_DEFAULT;
}

/**
 * Returns true if any dimension is null/undefined/zero, meaning
 * defaults were or should be applied.
 */
export function hasMissingDimensions(
  length_mm: number | null | undefined,
  width_mm: number | null | undefined,
  height_mm: number | null | undefined,
): boolean {
  return !length_mm || !width_mm || !height_mm;
}
