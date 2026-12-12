/**
 * Type definitions for EN 50272-2 ventilation design engine.
 * Used by ventilation-design.ts, the ventilation API route, and AI tools.
 */

/** Hybrid ventilation split between natural and forced airflow. */
export interface HybridVentilationSplit {
  /** Fraction of total flow handled by natural ventilation (0-1). */
  naturalPercentage: number;
  /** Fraction of total flow handled by forced ventilation (0-1). */
  forcedPercentage: number;
  /** Natural ventilation flow (m3/h). */
  naturalFlow: number;
  /** Forced (mechanical) ventilation flow (m3/h). */
  forcedFlow: number;
  /** Required natural aperture area (cm2). */
  minimumAperture: number;
  /** Flow shortfall transferred to forced system if natural capacity limited (m3/h). */
  residualShortfall: number;
  /** Whether the hybrid split meets EN 50272-2 requirements. */
  isCompliant: boolean;
}

/** Environmental correction factors for gas volume adjustment. */
export interface EnvironmentalCorrections {
  /** Reference temperature (K). */
  referenceTemperatureK: number;
  /** Actual operating temperature (C). */
  actualTemperatureCelsius: number;
  /** Temperature correction factor (T_actual / T_ref). */
  temperatureFactor: number;
  /** Reference atmospheric pressure (Pa). */
  referencePressurePa: number;
  /** Site altitude above sea level (m). */
  altitudeMeters: number;
  /** Pressure at altitude (Pa). */
  pressureAtAltitude: number;
  /** Pressure correction factor (P_ref / P_altitude). */
  pressureFactor: number;
  /** Combined environmental correction factor. */
  combinedFactor: number;
}

/** Fan system design specification. */
export interface FanSystemDesign {
  /** Number of working fans required. */
  baseFans: number;
  /** Number of redundant fans (N+1). */
  redundancy: number;
  /** Total installed fans (baseFans + redundancy). */
  totalFans: number;
  /** Flow rate per working fan (m3/h). */
  perFanFlow: number;
  /** Total required duct cross-sectional area (m2). */
  ductArea: number;
  /** Equivalent circular duct diameter (mm). */
  ductDiameter: number;
  /** Design air velocity in duct (m/s). */
  designVelocity: number;
  /** Fan configuration description. */
  configuration: string;
}

/** Compliance check result for a single standard. */
export interface ComplianceCheck {
  /** Standard identifier. */
  standard: string;
  /** Whether the design meets this standard. */
  passed: boolean;
  /** Description of the check. */
  description: string;
}

/** Input parameters for ventilation design calculation. */
export interface VentilationDesignInput {
  /** H2 production rate from H2 venting engine (m3/h). */
  hydrogenProductionRate: number;
  /** Required ventilation flow from H2 venting engine (m3/h). */
  ventilationFlow: number;
  /** Room height (m). */
  roomHeight: number;
  /** Height difference between inlet and outlet for stack effect (m, optional). */
  heightDifference?: number;
  /** Operating temperature (C). */
  temperatureCelsius: number;
  /** Site altitude above sea level (m). */
  altitudeMeters: number;
}

/** Complete ventilation design result. */
export interface VentilationDesignResult {
  /** Hybrid natural/forced ventilation split. */
  hybridSplit: HybridVentilationSplit;
  /** Environmental correction factors applied. */
  environmentalCorrections: EnvironmentalCorrections;
  /** Ventilation flow after environmental corrections (m3/h). */
  correctedVentilationFlow: number;
  /** Forced fan system design specification. */
  fanSystem: FanSystemDesign;
  /** Natural ventilation aperture area (cm2). */
  apertureArea: number;
  /** Equivalent circular aperture diameter (mm). */
  equivalentDiameter: number;
  /** Multi-standard compliance checks. */
  compliance: ComplianceCheck[];
  /** Context-aware design recommendations. */
  recommendations: string[];
  /** Operational warnings. */
  warnings: string[];
}
