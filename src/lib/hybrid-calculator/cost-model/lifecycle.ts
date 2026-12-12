/**
 * Lifecycle Cost & LCOE — EBATT-107 Sprint 1
 *
 * Net present value calculation, battery replacement schedule,
 * and levelized cost of energy computation.
 */

import type { CostModelConfig } from './types';

// ── NPV Discount Factor ────────────────────────────────────────────────

/**
 * Compute the present value discount factor for a given year.
 * PV = FV / (1 + r)^n
 */
export function discountFactor(rate: number, year: number): number {
  return 1 / Math.pow(1 + rate, year);
}

/**
 * Compute the present value of a uniform annual series over N years.
 * PVA = payment * [(1 - (1+r)^-N) / r]
 * Returns payment * N if rate is 0 (no discounting).
 */
export function presentValueAnnuity(
  annualPayment: number,
  rate: number,
  years: number,
): number {
  if (rate === 0) return annualPayment * years;
  return annualPayment * (1 - Math.pow(1 + rate, -years)) / rate;
}

// ── Battery Replacement Schedule ────────────────────────────────────────

/**
 * Compute the NPV of all battery replacement costs over the project lifetime.
 * Replacements occur at intervals of batteryLifetimeYears.
 * The initial battery cost is NOT included (it's in capex).
 */
export function computeBatteryReplacementNPV(
  batteryCapex: number,
  config: CostModelConfig,
): number {
  if (batteryCapex <= 0) return 0;

  let totalNPV = 0;
  let replacementYear = config.batteryLifetimeYears;

  while (replacementYear < config.projectLifetimeYears) {
    totalNPV += batteryCapex * discountFactor(config.discountRate, replacementYear);
    replacementYear += config.batteryLifetimeYears;
  }

  return totalNPV;
}

/**
 * Return the years at which battery replacements occur.
 */
export function getBatteryReplacementYears(config: CostModelConfig): number[] {
  const years: number[] = [];
  let year = config.batteryLifetimeYears;
  while (year < config.projectLifetimeYears) {
    years.push(year);
    year += config.batteryLifetimeYears;
  }
  return years;
}

// ── Lifecycle Cost (NPV) ────────────────────────────────────────────────

/**
 * Compute the total lifecycle cost as NPV.
 *
 * lifecycleCost = totalCapex
 *               + PV(annual operating costs over project lifetime)
 *               + PV(battery replacements)
 */
export function computeLifecycleCost(
  totalCapex: number,
  annualOperating: number,
  batteryCapex: number,
  config: CostModelConfig,
): number {
  const opexNPV = presentValueAnnuity(
    annualOperating,
    config.discountRate,
    config.projectLifetimeYears,
  );
  const replacementNPV = computeBatteryReplacementNPV(batteryCapex, config);

  return totalCapex + opexNPV + replacementNPV;
}

// ── LCOE ────────────────────────────────────────────────────────────────

/**
 * Compute the levelized cost of energy.
 *
 * LCOE = lifecycleCost / PV(totalEnergyDemand over project lifetime)
 *
 * Uses the same discount rate to discount future energy consumption,
 * which is standard practice per NREL/IRENA methodology.
 *
 * Returns 0 if totalAnnualDemand is 0 (no demand — LCOE is not meaningful).
 * Zero is used instead of Infinity because Infinity is not JSON-serializable.
 */
export function computeLCOE(
  lifecycleCost: number,
  totalAnnualDemandKWh: number,
  config: CostModelConfig,
): number {
  if (totalAnnualDemandKWh <= 0) return 0;

  const discountedEnergy = presentValueAnnuity(
    totalAnnualDemandKWh,
    config.discountRate,
    config.projectLifetimeYears,
  );

  return lifecycleCost / discountedEnergy;
}
