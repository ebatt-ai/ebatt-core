/**
 * Constants for EN 50272-2 ventilation design engine.
 * Covers hybrid split ratios, environmental correction parameters,
 * fan sizing defaults, and aperture calculation coefficients.
 */

/** EN 50272-2 hybrid ventilation split ratios. */
export const HYBRID_SPLIT = {
  /** Fraction of total flow via natural ventilation. */
  NATURAL_FRACTION: 0.30,
  /** Fraction of total flow via forced (mechanical) ventilation. */
  FORCED_FRACTION: 0.70,
} as const;

/** EN 50272-2 aperture calculation constants. */
export const APERTURE = {
  /** Coefficient for natural aperture formula: A = C * Q / sqrt(h). */
  NATURAL_COEFFICIENT: 28.8,
  /** Minimum aperture area per EN 50272-2 (cm2). */
  MINIMUM_AREA_CM2: 100,
} as const;

/** Environmental correction reference values. */
export const ENVIRONMENT = {
  /** Reference temperature for gas volume calculations (K). */
  REFERENCE_TEMP_K: 293,
  /** Standard atmospheric pressure at sea level (Pa). */
  REFERENCE_PRESSURE_PA: 101325,
  /** Molar mass of air (kg/mol). */
  MOLAR_MASS_AIR: 0.029,
  /** Universal gas constant (J/(mol*K)). */
  GAS_CONSTANT: 8.314,
  /** Gravitational acceleration (m/s2). */
  GRAVITY: 9.8,
} as const;

/** Fan system sizing parameters. */
export const FAN_SIZING = {
  /** Design air velocity in ductwork (m/s). */
  DESIGN_VELOCITY_MS: 5,
  /** Maximum flow per single fan (m3/h). */
  MAX_FAN_FLOW_M3H: 500,
  /** Minimum number of working fans (before redundancy). */
  MIN_FAN_COUNT: 2,
  /** Number of redundant standby fans (N+1). */
  DEFAULT_REDUNDANCY: 1,
} as const;

/** Altitude validation limits. */
export const ALTITUDE_LIMITS = {
  /** Minimum valid altitude (m, below sea level). */
  MIN: -200,
  /** Maximum valid altitude (m). */
  MAX: 3000,
} as const;

/** Warning thresholds for operational alerts. */
export const WARNING_THRESHOLDS = {
  /** Altitude above which a warning is generated (m). */
  HIGH_ALTITUDE: 1500,
  /** Temperature below which a cold warning is generated (C). */
  COLD_TEMPERATURE: -20,
  /** Temperature above which a heat warning is generated (C). */
  HOT_TEMPERATURE: 45,
  /** Forced flow above which a large-system warning is generated (m3/h). */
  LARGE_SYSTEM_FLOW: 2000,
  /** Environmental correction factor above which a warning is generated. */
  HIGH_CORRECTION_FACTOR: 1.3,
} as const;
