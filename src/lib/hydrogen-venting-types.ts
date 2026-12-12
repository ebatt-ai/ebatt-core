// ============== EN 50272-2 HYDROGEN VENTING INTERNAL TYPES ==============
//
// Internal types for EN 50272-2 hydrogen venting calculations
// These are used for domain-specific calculations and mapped to generated types at API boundaries
// Following Planner guidance for schema-first compliance

/**
 * Internal hydrogen venting calculation result
 * Contains all calculation outputs in domain-specific format
 */
export interface HydrogenVentingCalculationResult {
  hydrogenProduction: number; // m³/h - Hydrogen production rate
  ventilationFlow: number; // m³/h - Required ventilation flow
  apertureArea: number; // cm² - Required aperture area
  standardApertureArea: number; // cm² - Standard formula result (A = 28×Q)
  airChanges: number; // ACH - Air changes per hour
  equivalentDiameter: number; // cm - Equivalent circular opening diameter
  isCompliant: boolean; // EN 50272-2 compliance status
  safetyMargin: number; // % - Safety margin above minimum requirements
  warnings: string[]; // Warning messages
  recommendations: string[]; // Safety and optimization recommendations
  fanConfiguration?: FanConfiguration; // Optional fan configuration for hybrid systems
  calculations: CalculationBreakdown; // Detailed calculation breakdown
}

/**
 * Internal hydrogen venting validation issue
 * Simplified for internal validation logic
 */
export interface HydrogenVentingValidationIssue {
  id: string;
  ruleId: string;
  ruleName: string;
  severity: "critical" | "error" | "warning" | "info";
  message: string;
  field: string;
  value?: unknown;
  requiresApproval: boolean;
}

/**
 * Battery parameters for hydrogen calculation
 */
export interface BatteryParameters {
  batteryType: "VRLA" | "VLA" | "NiCad"; // Battery chemistry type
  chargingMethod: "Float" | "Boost"; // Charging method
  numCells: number; // Number of cells in series
  capacity: number; // Battery capacity (Ah)
  gasEvolutionCurrent: number; // Gas evolution current (mA/Ah)
  nominalVoltage: number; // Calculated system voltage
}

/**
 * Room parameters for ventilation calculation
 */
export interface RoomParameters {
  length: number; // Room length (m)
  width: number; // Room width (m)
  height: number; // Room height (m)
  volume: number; // Calculated room volume (m³)
  batteryVolume: number; // Volume occupied by batteries (m³)
  netVolume: number; // Net air volume (m³)
}

/**
 * Environmental conditions
 */
export interface EnvironmentalConditions {
  ambientTemperature: number; // Ambient temperature (°C)
  altitude: number; // Altitude above sea level (m)
  heightDifference: number; // Height difference inlet to outlet (m)
  temperatureRise: number; // Battery room temperature rise (K)
  atmosphericPressure?: number; // Atmospheric pressure (kPa)
}

/**
 * Ventilation system parameters
 */
export interface VentilationParameters {
  ventilationType: "Natural" | "Hybrid"; // Ventilation system type
  dilutionFactor: number; // Target H₂ concentration (%)
  useStackEffect: boolean; // Use enhanced stack effect calculation
  naturalFlow: number; // Natural ventilation flow (m³/h)
  forcedFlow?: number; // Forced ventilation flow (m³/h)
}

/**
 * Fan configuration for hybrid ventilation systems
 */
export interface FanConfiguration {
  baseFanFlowRate: number; // Base fan flow rate (m³/h)
  fanFlowMargin: number; // Safety margin (%)
  adjustedFanFlowRate: number; // Fan flow with margin (m³/h)
  fansInParallel: number; // Number of fans in normal operation
  redundantFans: number; // Number of redundant fans
  totalFans: number; // Total fans including redundancy
  perFanFlowRate: number; // Required flow per fan (m³/h)
}

/**
 * Detailed calculation breakdown for transparency
 */
export interface CalculationBreakdown {
  formula: {
    equation: string; // Mathematical formula used
    variables: Record<string, number>; // Variable values
    result: number; // Calculation result
  };
  steps: CalculationStep[]; // Step-by-step calculation process
  assumptions: string[]; // Assumptions made in calculation
  standards: string[]; // Standards applied
}

/**
 * Individual calculation step
 */
export interface CalculationStep {
  stepNumber: number; // Step sequence
  description: string; // Step description
  formula?: string; // Formula applied
  input: Record<string, number>; // Input values
  output: number; // Step result
  unit: string; // Unit of measurement
}

/**
 * Stack effect calculation parameters
 * Used for enhanced natural ventilation sizing
 */
export interface StackEffectParameters {
  dischargeCoefficient: number; // Cd - Discharge coefficient
  gravity: number; // g - Gravitational acceleration (m/s²)
  ambientTempK: number; // Ambient temperature (K)
  temperatureRise: number; // ΔT - Temperature rise (K)
  heightDifference: number; // h - Height difference (m)
  velocity: number; // Calculated stack velocity (m/s)
}

/**
 * Aperture sizing calculation result
 */
export interface ApertureSizingResult {
  standardArea: number; // cm² - Standard formula (A = 28×Q)
  stackEffectArea?: number; // cm² - Stack effect enhanced area
  finalArea: number; // cm² - Final selected area
  method: "standard" | "stack_effect"; // Calculation method used
  equivalentDiameter: number; // cm - Equivalent circular diameter
  rectangularOptions: RectangularAperture[]; // Alternative rectangular configurations
}

/**
 * Rectangular aperture configuration option
 */
export interface RectangularAperture {
  width: number; // cm
  height: number; // cm
  area: number; // cm²
  aspectRatio: number; // width/height
}

/**
 * Safety analysis result
 */
export interface SafetyAnalysisResult {
  hydrogenConcentration: number; // % - Calculated H₂ concentration
  safetyLevel: "safe" | "warning" | "danger"; // Safety classification
  complianceStatus: boolean; // EN 50272-2 compliance
  safetyMargin: number; // % - Safety margin
  criticalFactors: string[]; // Critical safety factors
  mitigationActions: string[]; // Recommended safety actions
}

/**
 * Calculation input summary for validation and display
 */
export interface CalculationInputs {
  battery: BatteryParameters;
  room: RoomParameters;
  environment: EnvironmentalConditions;
  ventilation: VentilationParameters;
  fan?: FanConfiguration;
}

/**
 * Complete hydrogen venting assessment result
 */
export interface HydrogenVentingAssessment {
  inputs: CalculationInputs;
  calculations: HydrogenVentingCalculationResult;
  safetyAnalysis: SafetyAnalysisResult;
  apertureSizing: ApertureSizingResult;
  compliance: {
    isCompliant: boolean;
    standard: string;
    issues: string[];
    approvals: string[];
  };
}

/**
 * Type guards for battery type validation
 */
export function isBatteryType(
  value: unknown,
): value is "VRLA" | "VLA" | "NiCad" {
  return typeof value === "string" && ["VRLA", "VLA", "NiCad"].includes(value);
}

/**
 * Type guards for charging method validation
 */
export function isChargingMethod(value: unknown): value is "Float" | "Boost" {
  return typeof value === "string" && ["Float", "Boost"].includes(value);
}

/**
 * Type guards for ventilation type validation
 */
export function isVentilationType(
  value: unknown,
): value is "Natural" | "Hybrid" {
  return typeof value === "string" && ["Natural", "Hybrid"].includes(value);
}

/**
 * Utility type for calculation status
 */
export type CalculationStatus =
  | "pending"
  | "calculating"
  | "completed"
  | "error";

/**
 * Utility type for severity levels
 */
export type SeverityLevel = "critical" | "error" | "warning" | "info";

/**
 * Utility type for compliance levels
 */
export type ComplianceLevel = "compliant" | "non_compliant" | "requires_review";
