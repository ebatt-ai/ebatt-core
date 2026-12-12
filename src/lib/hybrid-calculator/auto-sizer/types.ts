/**
 * Auto-Sizer Types — EBATT-109 Sprint 1
 *
 * Types for the Quick Design entry flow that converts 5 user answers
 * into 3 optimized SimulationInput configurations.
 */

import type { SimulationInput } from '../engine/types';
import type { CostModelConfig } from '../cost-model/types';
import type {
  RapsChemistry,
  RapsGoverningCheck,
  RapsMethodVersion,
  RapsSizingResult,
} from '@/lib/calculations/shared/raps-types';

// ── User Input ────────────────────────────────────────────────────────────

export type QuickDesignSize = 'small' | 'medium' | 'large';

export type BudgetPreference = 'economy' | 'balanced' | 'premium';

export type AutonomyHours = 4 | 8 | 12 | 18 | 24;

export const AUTONOMY_OPTIONS: readonly AutonomyHours[] = [4, 8, 12, 18, 24];

export interface QuickDesignLocation {
  latitude: number;
  longitude: number;
  country?: string;
}

export interface QuickDesignSolarData {
  /** 12 monthly clearness indices (0–1) */
  monthlyKtm: number[];
  /** 12 monthly ambient temperatures (°C) */
  ambientTemp: number[];
}

/** The CYC-1 inputs the Quick Design form can carry (EBATT-952 §4.1). */
export interface QuickDesignCyclingInputs {
  /** Entered maximum depth of discharge, 0 < d <= 1. Required for lead-acid. */
  maxDepthOfDischarge?: number;
  /** Entered daily depth of discharge, 0 < d <= 1. Blank means CYC-1's 0.8 for lithium only. */
  dailyDepthOfDischargeLimit?: number;
  /** The lead-acid 100-hour capacity in Ah; refused for lithium. */
  ratedAh100h?: number;
  /** The cycle-life rating: all five figures or none. */
  cycleLife?: {
    cycles: number;
    rateC: number;
    temperatureC: number;
    depthOfDischarge: number;
    endOfHealthFraction: number;
  };
  /** The design life the cycle-life check compares against, in years. */
  designLifeYears?: number;
}

export interface QuickDesignInput {
  /** One of the 10 load preset IDs (e.g. 'telecom', 'rural-clinic') */
  applicationId: string;
  /** Site scale */
  size: QuickDesignSize;
  /** GPS coordinates + optional country for regional cost lookup */
  location: QuickDesignLocation;
  /** Hours of battery autonomy without PV/generator */
  autonomyHours: AutonomyHours;
  /** Cost vs renewable trade-off preference */
  budgetPreference: BudgetPreference;
  /** Optional solar resource data from NASA POWER API */
  solarData?: QuickDesignSolarData;
  /** Battery chemistry; omitted means lithium (LFP). */
  chemistry?: RapsChemistry;
  /** Optional CYC-1 cycling inputs; a blank is omitted, never defaulted. */
  cycling?: QuickDesignCyclingInputs;
}

// ── Size Configuration ────────────────────────────────────────────────────

export interface SizeConfig {
  /** Multiplier applied to base load profile (1.0 = preset as-is) */
  scaleFactor: number;
  /** Human-readable label (e.g. "Small Telecom Tower") */
  label: string;
  /** Short description of what this size represents */
  description: string;
}

// ── Budget Scenario Configuration ─────────────────────────────────────────

export interface BudgetScenarioConfig {
  /** Scenario display label */
  label: string;
  /** PV sizing multiplier relative to daily demand coverage (e.g. 0.6 = 60%) */
  pvCoverageFraction: number;
  /** Battery autonomy multiplier (e.g. 0.8 = 80% of requested autonomy) */
  batteryAutonomyFraction: number;
  /** Generator sizing relative to peak load (e.g. 1.1 = 110%) */
  generatorSizingFraction: number;
  /** Engine control mode (1 = load-following, 2 = cycle-charging) */
  controlMode: 1 | 2;
  /** Fuel cost assumption ($/L) */
  fuelCostPerLitre: number;
}

// ── Output ────────────────────────────────────────────────────────────────

export interface QuickDesignMetrics {
  /** Total capital expenditure ($) */
  estimatedCapex: number;
  /** Levelised cost of energy ($/kWh) */
  estimatedLCOE: number;
  /** Estimated renewable energy fraction (0–1) */
  renewableFraction: number;
  /** Monthly diesel fuel cost ($) */
  monthlyFuelCost: number;
  /** Annual CO₂ savings vs diesel-only (kg/year) */
  co2SavingsKgYear: number;
}

/** One CYC-1 battery for one Quick Design scenario. Scalars only: it is JSON-serialisable. */
export interface QuickDesignBatterySizing {
  methodVersion: RapsMethodVersion;
  standard: string;
  governingCheck: RapsGoverningCheck;
  designTemperatureC: number;
  systemVoltage: number;
  installedAh: number;
  /** installedAh × systemVoltage / 1000. */
  batteryKWh: number;
  /** Simulation unit count and product-match units: max(1, ceil(installedAh / 100)). */
  nBatt: number;
  /** Engine floor: 1 − CYC-1's resolved maxDepthOfDischarge. */
  socMin: number;
  /** Battery's daily share of the load, autonomyHours × autonomyFraction / 24. */
  batteryShare: number;
  /** CYC-1's no-design-margin sentence, or null when a margin was entered. */
  designMarginNote: string | null;
  provisional: string | null;
  warnings: string[];
  notChecked: string[];
  /** CYC-1's chemistry; absent on outputs stored before EBATT-952. */
  chemistry?: RapsChemistry;
  /** The wizard's autonomy answer that produced this bank. */
  autonomyHours?: AutonomyHours;
  /** The 100-hour capacity used by a lead-acid body; null for lithium. */
  ratedAh100h?: number | null;
  /** The full CYC-1 result the report page prints; absent before EBATT-952. */
  cycling?: RapsSizingResult;
}

export interface QuickDesignScenario {
  /** Budget label: "Economy", "Balanced", or "Premium" */
  label: string;
  /** Budget preference key */
  budgetPreference: BudgetPreference;
  /** Valid SimulationInput for the CENTAUR engine */
  simulationInput: SimulationInput;
  /** Cost model config used for this scenario */
  costConfig: CostModelConfig;
  /** Heuristic performance/cost metrics */
  metrics: QuickDesignMetrics;
  /** CYC-1 bank for this scenario; absent on outputs stored before EBATT-944. */
  batterySizing?: QuickDesignBatterySizing;
}

export interface AutoSizerOutput {
  /** Always 3 scenarios: economy, balanced, premium */
  scenarios: [QuickDesignScenario, QuickDesignScenario, QuickDesignScenario];
  /** Echo of the user input */
  input: QuickDesignInput;
  /** Estimated peak sun hours used for sizing */
  peakSunHours: number;
  /** Regional cost config ID used */
  regionId: string;
}
