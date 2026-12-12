/**
 * Component Cost Calculators — EBATT-107 Sprint 1
 *
 * Computes capital expenditure and annual operating costs
 * for each component of a hybrid energy system.
 */

import type { SimulationInput, SimulationSummary } from '../engine/types';
import type {
  CostModelConfig,
  ComponentCosts,
  AnnualOperatingCosts,
} from './types';

// ── Constants ───────────────────────────────────────────────────────────

/** Watts per kilowatt — used for W→kW conversion */
const WATTS_PER_KILOWATT = 1000;

// ── Capital Costs ───────────────────────────────────────────────────────

/**
 * Compute PV array capital cost.
 * pStc is in Watts; cost is per kWp.
 */
export function computePVCapex(
  input: SimulationInput,
  config: CostModelConfig,
): number {
  if (!input.pv) return 0;
  const pvKWp = input.pv.pStc / WATTS_PER_KILOWATT;
  return pvKWp * config.pvCostPerKWp;
}

/**
 * Compute battery bank capital cost.
 * Battery capacity in kWh = nBatt * vDc * qmax / 1000.
 * qmax is not directly on BatteryParams — we estimate from discharge data.
 * For cost purposes, use a simplified capacity estimate:
 * capacity_kWh = nBatt * vDc * estimatedAh / 1000
 * where estimatedAh = max(currents) * max(times) as a rough C-rate proxy.
 */
export function computeBatteryCapex(
  input: SimulationInput,
  config: CostModelConfig,
): number {
  if (!input.battery) return 0;
  // Use override if provided (e.g. engine-derived qmax), else estimate from discharge data
  if (config.batteryCapacityKwhOverride != null && config.batteryCapacityKwhOverride > 0) {
    return config.batteryCapacityKwhOverride * config.battCostPerKWh;
  }
  const capacityKWh = estimateBatteryCapacityKWh(input);
  return capacityKWh * config.battCostPerKWh;
}

/**
 * Estimate battery bank capacity in kWh from input parameters.
 * Uses the longest discharge time at the highest current as the Ah estimate.
 */
export function estimateBatteryCapacityKWh(input: SimulationInput): number {
  if (!input.battery) return 0;
  const { nBatt, vDc, currents, times } = input.battery;
  if (currents.length === 0 || times.length === 0) return 0;

  // Estimate Ah from discharge data: max(current * time) gives capacity
  let maxAh = 0;
  for (let i = 0; i < currents.length; i++) {
    const ah = currents[i] * (times[i] ?? 0);
    if (ah > maxAh) maxAh = ah;
  }
  // Total bank capacity: nBatt batteries in parallel * voltage * Ah / 1000
  return (nBatt * vDc * maxAh) / WATTS_PER_KILOWATT;
}

/**
 * Compute generator capital cost.
 * pGen is in kW.
 */
export function computeGeneratorCapex(
  input: SimulationInput,
  config: CostModelConfig,
): number {
  if (!input.generator) return 0;
  const { nGen, pGen } = input.generator;
  return nGen * pGen * config.genCostPerKW;
}

/**
 * Compute full capital expenditure breakdown including BOS.
 */
export function computeComponentCosts(
  input: SimulationInput,
  config: CostModelConfig,
): ComponentCosts {
  const pvCapex = computePVCapex(input, config);
  const batteryCapex = computeBatteryCapex(input, config);
  const generatorCapex = computeGeneratorCapex(input, config);
  const equipmentTotal = pvCapex + batteryCapex + generatorCapex;
  const bosCapex = equipmentTotal * config.bosMultiplier;

  return {
    pvCapex,
    batteryCapex,
    generatorCapex,
    bosCapex,
    totalCapex: equipmentTotal + bosCapex,
  };
}

// ── Annual Operating Costs ──────────────────────────────────────────────

/**
 * Estimate annual generator runtime hours from simulation results.
 * runtime_hours = loadSupplied_kWh / (pGen_kW * nGen)
 */
export function estimateGeneratorRuntimeHours(
  input: SimulationInput,
  sim: SimulationSummary,
): number {
  if (!input.generator || !sim.generatorOutput) return 0;
  const totalCapacityKW = input.generator.nGen * input.generator.pGen;
  if (totalCapacityKW <= 0) return 0;
  return sim.generatorOutput.loadSupplied / totalCapacityKW;
}

/**
 * Compute annual operating costs from simulation results.
 */
export function computeAnnualOperatingCosts(
  input: SimulationInput,
  sim: SimulationSummary,
  config: CostModelConfig,
  componentCosts: ComponentCosts,
): AnnualOperatingCosts {
  // Fuel
  const fuel =
    sim.generatorOutput && input.generator
      ? sim.generatorOutput.fuelUsed * input.generator.cFuel
      : 0;

  // PV O&M
  const pvOM = componentCosts.pvCapex * config.pvOMPercent;

  // Battery O&M
  const batteryOM = componentCosts.batteryCapex * config.battOMPercent;

  // Generator O&M — fixed percentage
  const generatorOMFixed = componentCosts.generatorCapex * config.genOMPercent;

  // Generator O&M — runtime-based
  const runtimeHours = estimateGeneratorRuntimeHours(input, sim);
  const generatorOMRuntime = runtimeHours * config.genOMPerHour;

  const totalOM =
    pvOM + batteryOM + generatorOMFixed + generatorOMRuntime;

  return {
    fuel,
    pvOM,
    batteryOM,
    generatorOMFixed,
    generatorOMRuntime,
    totalOM,
    totalAnnual: fuel + totalOM,
  };
}
