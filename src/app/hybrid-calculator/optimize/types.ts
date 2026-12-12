/**
 * Optimization Tab UI Types — EBATT-108 Sprint 1
 *
 * Defines UI-specific state types, display constants, and helper extractors.
 * Backend types (OptimizerConfig, ParetoSolution, etc.) imported from optimizer module.
 */

import type { ParetoSolution } from '@/lib/hybrid-calculator/optimizer/types';
import type { CostModelConfig } from '@/lib/hybrid-calculator/cost-model/types';
import type { HybridFormState } from '@/lib/hybrid-calculator/form-types';
import type { OptimizationPreset, ConstraintInputs } from '@/lib/hybrid-calculator/optimizer/presets';

// Re-export for convenience
export type { OptimizationPreset, ConstraintInputs };

// ── Optimization Status ────────────────────────────────────────────────

export type OptimizationStatus =
  | 'configuring'
  | 'running'
  | 'complete'
  | 'error';

// ── Tab Props ──────────────────────────────────────────────────────────

/** Design variables from a ParetoSolution, used by onApplyDesign callback */
export interface OptimizedDesign {
  pvPeakKw?: number;
  nBatt?: number;
  pGen?: number;
  controlMode?: number;
}

export interface OptimizationTabProps {
  simulationId: string;
  topologyId: number;
  formState: HybridFormState;
  onApplyDesign?: (design: OptimizedDesign) => void;
}

// ── Scatter Axis ───────────────────────────────────────────────────────

export type ObjectiveAxis =
  | 'lcoe'
  | 'unsuppliedPercent'
  | 'renewableFraction'
  | 'totalCapex'
  | 'annualFuel';

export const AXIS_LABELS: Record<ObjectiveAxis, string> = {
  lcoe: 'LCOE ($/kWh)',
  unsuppliedPercent: 'Unsupplied (%)',
  renewableFraction: 'Renewable Fraction (%)',
  totalCapex: 'Total Capex ($)',
  annualFuel: 'Annual Fuel ($/yr)',
};

/**
 * Extract a display metric from a ParetoSolution for chart axes.
 */
export function extractMetric(solution: ParetoSolution, axis: ObjectiveAxis): number {
  switch (axis) {
    case 'lcoe':
      return solution.meanObjectives['lcoe'] ?? 0;
    case 'unsuppliedPercent':
      return solution.meanObjectives['unsuppliedPercent'] ?? solution.meanSummary.unsuppliedPercent;
    case 'renewableFraction': {
      const raw = solution.meanObjectives['renewableFraction'];
      if (raw != null) return raw * 100;
      const pv = solution.meanSummary.pvOutput?.totalPV ?? 0;
      const demand = solution.meanSummary.totalEnergyDemand;
      return demand > 0 ? (pv / demand) * 100 : 0;
    }
    case 'totalCapex':
      return solution.meanObjectives['totalCapex'] ?? 0;
    case 'annualFuel':
      return solution.meanObjectives['annualFuel'] ?? 0;
  }
}

// ── Progress Stage Labels ──────────────────────────────────────────────

export const STAGE_LABELS: Record<string, string> = {
  sampling: 'Sampling design space',
  evolving: 'Evolving solutions',
  validating: 'Validating Pareto front',
};

// ── Run Request ────────────────────────────────────────────────────────

export interface OptimizeRequest {
  simulationId: string;
  preset: OptimizationPreset;
  costConfig?: Partial<CostModelConfig>;
  constraints?: Partial<ConstraintInputs>;
}

// ── Scenario Card Data ────────────────────────────────────────────────

export interface ScenarioCardData {
  index: number;
  label: string;
  lcoe: number;
  unsuppliedPercent: number;
  renewableFraction: number;
  totalCapex: number;
  annualFuelCost: number;
  batteryCapacityKwh: number;
  design: OptimizedDesign;
}

/**
 * Convert a ParetoSolution to display-ready ScenarioCardData.
 * Battery capacity = nBatt * batteryUnitV * batteryUnitAh / 1000.
 */
export function toScenarioCard(
  solution: ParetoSolution,
  index: number,
  batteryUnitV: number,
  batteryUnitAh: number,
): ScenarioCardData {
  const design: OptimizedDesign = {
    pvPeakKw: typeof solution.design['pvPeakKw'] === 'number' ? solution.design['pvPeakKw'] : undefined,
    nBatt: typeof solution.design['nBatt'] === 'number' ? solution.design['nBatt'] : undefined,
    pGen: typeof solution.design['pGen'] === 'number' ? solution.design['pGen'] : undefined,
    controlMode: typeof solution.design['controlMode'] === 'number' ? solution.design['controlMode'] : undefined,
  };

  const nBatt = design.nBatt ?? 0;
  const batteryCapacityKwh = (nBatt * batteryUnitV * batteryUnitAh) / 1000;

  const pvTotal = solution.meanSummary.pvOutput?.totalPV ?? 0;
  const demand = solution.meanSummary.totalEnergyDemand;
  const renewableFraction = demand > 0 ? (pvTotal / demand) * 100 : 0;

  return {
    index,
    label: solution.scenarioLabel ?? `Solution ${index + 1}`,
    lcoe: solution.meanObjectives['lcoe'] ?? 0,
    unsuppliedPercent: solution.meanObjectives['unsuppliedPercent'] ?? solution.meanSummary.unsuppliedPercent,
    renewableFraction,
    totalCapex: solution.meanObjectives['totalCapex'] ?? 0,
    annualFuelCost: solution.meanObjectives['annualFuel'] ?? 0,
    batteryCapacityKwh,
    design,
  };
}
