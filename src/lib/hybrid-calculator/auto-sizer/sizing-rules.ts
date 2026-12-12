/**
 * Sizing Rules — EBATT-109 Sprint 1
 *
 * Pure functions that size PV and generator components from load profile
 * characteristics and budget preference. EBATT-944 moved battery sizing
 * to `auto-sizer.ts` (interim, until the CYC-1 bank) and the
 * SimulationInput builder to `simulation-input.ts`.
 *
 * All sizing is heuristic — results are refined by the CENTAUR engine
 * in Sprint 4 (simulation verification).
 */

import type { SimulationInput } from '../engine/types';
import type { CostModelConfig } from '../cost-model/types';
import type { BudgetScenarioConfig, QuickDesignMetrics } from './types';
import { computeComponentCosts } from '../cost-model/component-costs';
import { computeLifecycleCost, computeLCOE } from '../cost-model/lifecycle';

// ── Constants ─────────────────────────────────────────────────────────────

/** Diesel CO₂ emission factor (kg CO₂ per litre) — IPCC 2006 */
const DIESEL_CO2_KG_PER_LITRE = 2.68;

/** Average diesel fuel consumption (litres per kWh) — typical genset */
export const DEFAULT_FUEL_CONSUMPTION_L_PER_KWH = 0.27;

/** Default fuel cost ($/litre) used when not specified */
const DEFAULT_FUEL_COST_PER_LITRE = 1.20;

/** Default PV system efficiency (fraction) */
const PV_SYSTEM_EFFICIENCY = 0.80;

/** Map system peak load (kW) to appropriate DC bus voltage */
export const NOMINAL_VOLTAGE: ReadonlyArray<{ maxPeakKW: number; voltage: number }> = [
  { maxPeakKW: 5, voltage: 24 },
  { maxPeakKW: 20, voltage: 48 },
  { maxPeakKW: 100, voltage: 48 },
  { maxPeakKW: Infinity, voltage: 96 },
];

/** Country → regional cost config ID */
export const COUNTRY_REGION_MAP: Record<string, string> = {
  // Sub-Saharan Africa
  NG: 'sub-saharan-africa', KE: 'sub-saharan-africa', TZ: 'sub-saharan-africa',
  GH: 'sub-saharan-africa', ZA: 'sub-saharan-africa', ET: 'sub-saharan-africa',
  UG: 'sub-saharan-africa', RW: 'sub-saharan-africa', CD: 'sub-saharan-africa',
  SN: 'sub-saharan-africa', CM: 'sub-saharan-africa', CI: 'sub-saharan-africa',
  MZ: 'sub-saharan-africa', MW: 'sub-saharan-africa', ZM: 'sub-saharan-africa',
  ZW: 'sub-saharan-africa', AO: 'sub-saharan-africa', MG: 'sub-saharan-africa',
  ML: 'sub-saharan-africa', BF: 'sub-saharan-africa', NE: 'sub-saharan-africa',
  // Southeast Asia
  ID: 'southeast-asia', PH: 'southeast-asia', VN: 'southeast-asia',
  TH: 'southeast-asia', MM: 'southeast-asia', MY: 'southeast-asia',
  KH: 'southeast-asia', LA: 'southeast-asia', SG: 'southeast-asia',
  BN: 'southeast-asia', TL: 'southeast-asia',
};

/** Budget scenario configurations */
export const BUDGET_SCENARIOS: Record<string, BudgetScenarioConfig> = {
  economy: {
    label: 'Economy',
    pvCoverageFraction: 0.6,
    batteryAutonomyFraction: 0.8,
    generatorSizingFraction: 1.1,
    controlMode: 1,
    fuelCostPerLitre: DEFAULT_FUEL_COST_PER_LITRE,
  },
  balanced: {
    label: 'Balanced',
    pvCoverageFraction: 1.0,
    batteryAutonomyFraction: 1.0,
    generatorSizingFraction: 0.8,
    controlMode: 2,
    fuelCostPerLitre: DEFAULT_FUEL_COST_PER_LITRE,
  },
  premium: {
    label: 'Premium',
    pvCoverageFraction: 1.4,
    batteryAutonomyFraction: 1.2,
    generatorSizingFraction: 0.6,
    controlMode: 2,
    fuelCostPerLitre: DEFAULT_FUEL_COST_PER_LITRE,
  },
};

// ── Helpers ───────────────────────────────────────────────────────────────

/**
 * Infer regional cost config ID from ISO-3166-1 alpha-2 country code.
 * Returns 'global' if country is unknown or not mapped.
 */
export function inferRegion(country?: string): string {
  if (!country) return 'global';
  return COUNTRY_REGION_MAP[country.toUpperCase()] ?? 'global';
}

/**
 * Estimate Peak Sun Hours from latitude.
 * Uses a simple cosine model: PSH peaks at equator (~5.5h), drops at poles (~2h).
 */
export function computePSH(latitude: number): number {
  const absLat = Math.abs(latitude);
  const psh = 5.5 - 3.5 * Math.pow(absLat / 90, 1.5);
  return Math.max(2.0, Math.min(6.0, psh));
}

/**
 * Select DC bus voltage based on peak system load.
 */
export function selectVoltage(peakLoadKW: number): number {
  for (const tier of NOMINAL_VOLTAGE) {
    if (peakLoadKW <= tier.maxPeakKW) return tier.voltage;
  }
  return 96;
}

// ── Sizing Functions ──────────────────────────────────────────────────────

/**
 * Size PV array (watts peak, STC).
 *
 * @param dailyLoadKWh Daily energy demand (kWh)
 * @param psh Peak sun hours
 * @param coverageFraction PV coverage target (e.g. 1.0 = 100% of daily demand)
 * @returns PV rated power in watts (pStc)
 */
export function sizePV(
  dailyLoadKWh: number,
  psh: number,
  coverageFraction: number,
): number {
  const requiredKWp = (dailyLoadKWh * coverageFraction) / (psh * PV_SYSTEM_EFFICIENCY);
  return Math.round(requiredKWp * 1000);
}

/**
 * Size diesel generator (kW rated).
 *
 * @param peakLoadKW Peak load (kW)
 * @param sizingFraction Generator sizing multiplier (e.g. 1.1 = 110% of peak)
 * @returns Generator rated power (kW)
 */
export function sizeGenerator(
  peakLoadKW: number,
  sizingFraction: number,
): number {
  return Math.ceil(peakLoadKW * sizingFraction);
}

// ── Metrics Computation ───────────────────────────────────────────────────

/**
 * Compute heuristic performance metrics for a scenario.
 * These are approximate — Sprint 4 simulation verification refines them.
 */
export function computeMetrics(
  simulationInput: SimulationInput,
  costConfig: CostModelConfig,
  fuelCostPerLitre: number,
): QuickDesignMetrics {
  const componentCosts = computeComponentCosts(simulationInput, costConfig);

  const dailyLoadKWh = computeDailyLoadKWh(simulationInput.load.summerLoad);
  const annualDemandKWh = dailyLoadKWh * 365;

  const pvKWp = simulationInput.pv ? simulationInput.pv.pStc / 1000 : 0;
  const psh = computePSH(simulationInput.system.latitude);
  const annualPVGenKWh = pvKWp * psh * 365 * PV_SYSTEM_EFFICIENCY;

  const renewableFraction = annualDemandKWh > 0
    ? Math.min(1.0, annualPVGenKWh / annualDemandKWh)
    : 0;

  const dieselDemandKWh = annualDemandKWh * (1 - renewableFraction);
  const annualFuelLitres = dieselDemandKWh * DEFAULT_FUEL_CONSUMPTION_L_PER_KWH;
  const annualFuelCost = annualFuelLitres * fuelCostPerLitre;

  const annualOM = componentCosts.totalCapex * 0.02;
  const annualOperating = annualFuelCost + annualOM;

  const lifecycleCost = computeLifecycleCost(
    componentCosts.totalCapex,
    annualOperating,
    componentCosts.batteryCapex,
    costConfig,
  );

  const lcoe = computeLCOE(lifecycleCost, annualDemandKWh, costConfig);

  const dieselOnlyAnnualCO2 = annualDemandKWh
    * DEFAULT_FUEL_CONSUMPTION_L_PER_KWH
    * DIESEL_CO2_KG_PER_LITRE;
  const actualCO2 = annualFuelLitres * DIESEL_CO2_KG_PER_LITRE;
  const co2SavingsKgYear = Math.max(0, dieselOnlyAnnualCO2 - actualCO2);

  return {
    estimatedCapex: Math.round(componentCosts.totalCapex),
    estimatedLCOE: Math.round(lcoe * 1000) / 1000,
    renewableFraction: Math.round(renewableFraction * 100) / 100,
    monthlyFuelCost: Math.round(annualFuelCost / 12),
    co2SavingsKgYear: Math.round(co2SavingsKgYear),
  };
}

function computeDailyLoadKWh(hourlyLoads: number[]): number {
  return hourlyLoads.reduce((sum, kw) => sum + kw, 0);
}
