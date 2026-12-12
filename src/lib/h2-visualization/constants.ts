/**
 * Constants for H2 concentration visualization.
 * Thresholds based on EN 50272-2 and IEC 62485-2 safety limits.
 *
 * Hydrogen lower explosive limit (LEL) is 4.0% by volume in air.
 * EN 50272-2 targets 1.0% as safe maximum (25% of LEL).
 */

import type { ConcentrationZone } from "./types";

/** Concentration threshold boundaries (percent H2 by volume). */
export const CONCENTRATION_THRESHOLDS = {
  /** Below this: safe zone. */
  SAFE_MAX: 1.0,
  /** Below this: caution zone (1.0% - 1.5%). */
  CAUTION_MAX: 1.5,
  /** Below this: warning zone (1.5% - 2.0%). */
  WARNING_MAX: 2.0,
  /** At or above WARNING_MAX: danger zone (>=2.0%). */
} as const;

/** Grid resolution configuration. */
export const GRID_CONFIG = {
  /** Target cell size in meters. */
  TARGET_CELL_SIZE: 0.25,
  /** Minimum grid cells in any dimension. */
  MIN_CELLS: 4,
  /** Maximum grid cells in any dimension (performance cap). */
  MAX_CELLS: 80,
} as const;

/** Color mapping for SVG rendering (hex values). */
export const ZONE_COLORS: Record<ConcentrationZone, string> = {
  safe: "#22c55e",
  caution: "#eab308",
  warning: "#f97316",
  danger: "#ef4444",
} as const;

/** Zone display labels. */
export const ZONE_LABELS: Record<ConcentrationZone, string> = {
  safe: "Safe (<1.0%)",
  caution: "Caution (1.0-1.5%)",
  warning: "Warning (1.5-2.0%)",
  danger: "Danger (>2.0%)",
} as const;

/**
 * Model tuning parameters for inverse-distance concentration calculation.
 * These control how quickly concentration decays from the source
 * and how effectively ventilation ports reduce concentration.
 */
export const MODEL_PARAMS = {
  /** Exponent for source influence decay (higher = sharper falloff). */
  SOURCE_DECAY_EXPONENT: 1.5,
  /** Exponent for sink influence decay (higher = more localized vent effect). */
  SINK_DECAY_EXPONENT: 1.2,
  /** Maximum source influence radius as fraction of room diagonal. */
  SOURCE_INFLUENCE_RADIUS: 1.0,
  /** Maximum sink influence radius as fraction of room diagonal. */
  SINK_INFLUENCE_RADIUS: 0.8,
  /** Minimum concentration floor (percent) — even far from source, trace H2 exists. */
  MINIMUM_CONCENTRATION: 0.01,
} as const;
