/**
 * IEEE 484 and NEC Article 480 clearance constants for battery room design.
 * All values in meters unless noted.
 *
 * Verified figures: the NEC 2023 Table 110.26(A)(1) working-space grid below (3 voltage bands ×
 * 3 Conditions) was checked against Mike Holt, "Changes to the NEC 2023", pp. 38-39 — a secondary
 * source; NFPA 70-2023 itself was not consulted (the workspace cannot read it, spec OD-3). Depths
 * are the exact feet conversions the repository already uses (3 ft = 0.914, 3.5 ft = 1.067,
 * 4 ft = 1.219, 5 ft = 1.524).
 *
 * NOT modelled: NEC 110.34(A) working space above 1000 V, the ≤ 60 V DC reduction and NEC's own
 * SI column (all need NFPA 70-2023 / Article 100, not readable here). The IEEE 484 values are
 * taken from generated/types.ts comments and spec documentation rather than from the standard.
 */

/** IEEE 484 clearance requirements (meters). */
export const IEEE_484 = {
  /** Minimum working space in front of battery rack (914mm / 36 inches). */
  WORKING_SPACE: 0.914,
  /** Minimum maintenance access on sides and rear (610mm / 24 inches). */
  MAINTENANCE_ACCESS: 0.610,
  /** Minimum aisle width between battery rows (914mm / 36 inches). */
  AISLE_WIDTH: 0.914,
} as const;

/** NEC Article 480 clearance requirements (meters). */
export const NEC_480 = {
  /** Minimum ventilation clearance between tiers (152mm / 6 inches). */
  VENTILATION_CLEARANCE: 0.152,
} as const;

/**
 * NEC 110.26(A)(1) working-space Condition: how many sides of the equipment have exposed live
 * parts. 1: live parts on one side and no live or grounded parts on the other; 2: live parts on
 * one side and grounded parts on the other; 3: live parts on both sides.
 */
export type NecCondition = 1 | 2 | 3;

/** Default Condition: 3 (the strictest of the three). */
export const DEFAULT_NEC_CONDITION: NecCondition = 3;

/**
 * Highest voltage NEC 110.26(A)(1) covers in this table (volts). Above it, NEC 110.34(A) applies
 * and is NOT modelled here — the lookup returns null rather than a deeper depth.
 */
export const NEC_WORKING_SPACE_MAX_V = 1000;

/**
 * NEC 2023 Table 110.26(A)(1) working space (metres) by nominal voltage band and Condition, as
 * exact feet conversions. Verified against Mike Holt, "Changes to the NEC 2023", pp. 38-39
 * (secondary source); NFPA 70-2023 not consulted. Above 1000 V the deeper 110.34(A) table is not
 * modelled.
 */
export const NEC_110_26_A1 = {
  BAND_0_150: { 1: 0.914, 2: 0.914, 3: 0.914 },
  BAND_151_600: { 1: 0.914, 2: 1.067, 3: 1.219 },
  BAND_601_1000: { 1: 0.914, 2: 1.219, 3: 1.524 },
} as const;

/** General room clearance requirements (meters). */
export const ROOM_CLEARANCES = {
  /** Minimum overhead clearance (2.1m / 7 feet). */
  OVERHEAD: 2.1,
  /** Minimum emergency exit width (1.07m / 42 inches). */
  MIN_EXIT_WIDTH: 1.07,
  /** Minimum perimeter clearance from walls (0.5m). */
  PERIMETER: 0.5,
} as const;

/** Room arrangement thresholds based on aspect ratio (length/width). */
export const ARRANGEMENT_THRESHOLDS = {
  /** LINEAR arrangement for narrow rooms: aspect ratio > 2.5. */
  LINEAR_MIN: 2.5,
  /** L_SHAPED arrangement: 1.5 <= aspect ratio <= 2.5. */
  L_SHAPED_MIN: 1.5,
  /** U_SHAPED arrangement: 0.8 <= aspect ratio < 1.5. */
  U_SHAPED_MIN: 0.8,
  /** ISLAND arrangement: aspect ratio < 0.8 (below U_SHAPED_MIN). */
} as const;

/**
 * Maximum battery count accepted by the Design Studio optimizer.
 * Raised from the original hard cap of 200 to cover several-hundred-to-low-
 * thousands stationary installations (IEEE 485/1115 string sizing).
 * NOTE: 2000 is a design judgement, NOT a value read from a standard or the
 * repo — see EBATT-276 / #342. Revisit if optimizer latency at this ceiling
 * proves unacceptable.
 */
export const MAX_DESIGN_BATTERY_COUNT = 2000;

/** Default battery physical dimensions (meters) — from config.json spatial.battery. */
export const DEFAULT_BATTERY_DIMS = {
  WIDTH: 0.6,
  DEPTH: 0.4,
  HEIGHT: 0.2,
} as const;

/**
 * Required NEC 110.26(A)(1) working space in metres for a nominal system voltage (used as the
 * voltage to ground, OD-7) and Condition.
 *
 * Returns null above 1000 V: NEC 110.26(A)(1) stops there, the deeper NEC 110.34(A) table is not
 * modelled, and no caller may present a >1000 V figure as an NEC requirement. Layout callers that
 * need a conservative spacing placeholder use the 601-1000 V cell explicitly and say so.
 */
export function getNec480WorkingSpace(
  systemVoltage: number,
  condition: NecCondition = DEFAULT_NEC_CONDITION,
): number | null {
  if (systemVoltage > NEC_WORKING_SPACE_MAX_V) return null;
  const band = systemVoltage <= 150
    ? NEC_110_26_A1.BAND_0_150
    : systemVoltage <= 600
      ? NEC_110_26_A1.BAND_151_600
      : NEC_110_26_A1.BAND_601_1000;
  return band[condition];
}

/** True when the voltage is outside NEC 110.26(A)(1)'s 1000 V scope. */
export function isAboveNecWorkingSpaceScope(systemVoltage: number): boolean {
  return systemVoltage > NEC_WORKING_SPACE_MAX_V;
}
