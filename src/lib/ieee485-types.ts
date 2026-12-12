// ============== IEEE 485 INTERNAL TYPES ==============
//
// Internal types for IEEE 485 calculations
// These are used for domain-specific calculations and mapped to generated types at API boundaries
// Following Planner guidance for schema-first compliance

/**
 * Internal IEEE 485 calculation result
 * Contains all calculation outputs in domain-specific format
 */
export interface IEEE485CalculationResult {
  temperatureFactors: TemperatureFactors;
  loadAnalysis: LoadAnalysis;
  capacityFactors: CapacityFactors;
  finalCapacity: number;
  warnings: string[];
}

/**
 * Internal IEEE 485 validation issue
 * Simplified for internal validation logic
 */
export interface IEEE485ValidationIssue {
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
 * Temperature correction factors per IEEE 485
 */
export interface TemperatureFactors {
  Kt: number; // Temperature correction factor
  adjustedPeukertN: number; // Temperature-adjusted Peukert exponent
  tempRateFactor: number; // Temperature rate factor
}

/**
 * Load analysis with peak-to-average ratio
 */
export interface LoadAnalysis {
  totalDuration: number; // hours
  avgCurrent: number; // A
  peakCurrent: number; // A
  peakToAverageRatio: number;
  totalAh: number; // Amp-hours calculated using time-step integration
}

/**
 * Capacity factors for final capacity calculation
 */
export interface CapacityFactors {
  tempMarginAdjustment: number;
  effectiveAgingFactor: number;
  effectiveEfficiency: number;
  totalMargin: number;
}
