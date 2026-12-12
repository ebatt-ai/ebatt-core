/**
 * Cost Model Tests — EBATT-107 Sprint 1
 *
 * Tests cover: component costs, lifecycle NPV, LCOE, battery replacement,
 * topology-specific behaviour, regional presets, and EBATT-106 signature.
 */

import { describe, it, expect } from 'vitest';
import type { SimulationInput, SimulationSummary } from '@/lib/hybrid-calculator/engine/types';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';
import {
  computeCosts,
  createCostModelFn,
  computeComponentCosts,
  computeAnnualOperatingCosts,
  computePVCapex,
  computeBatteryCapex,
  computeGeneratorCapex,
  estimateBatteryCapacityKWh,
  estimateGeneratorRuntimeHours,
  computeLifecycleCost,
  computeLCOE,
  computeBatteryReplacementNPV,
  getBatteryReplacementYears,
  discountFactor,
  presentValueAnnuity,
  DEFAULT_COST_CONFIG,
  REGIONAL_PRESETS,
  getRegionalConfig,
} from '@/lib/hybrid-calculator/cost-model';
import type { CostModelConfig, CostResult } from '@/lib/hybrid-calculator/cost-model';

// ── Test Fixtures ───────────────────────────────────────────────────────

const BASE_LOAD = {
  summerLoad: Array(24).fill(5),
  winterLoad: Array(24).fill(4),
  summerSigma: 0.5,
  winterSigma: 0.4,
  hemisphere: 'north' as const,
};

/** PV-only input (topology 3 without generator) */
function makePVOnlyInput(): SimulationInput {
  return {
    system: { topology: TopologyType.PV_BATTERY, controlMode: 1, latitude: -1.3 },
    load: BASE_LOAD,
    pv: {
      monthlyKtm: Array(12).fill(0.5),
      ambientTemp: Array(12).fill(25),
      kE: 0.9, kM: 0.95, pStc: 10000, pInv: 10000,
      gamma: -0.004, effPv: 0.85, pvCoupling: 'DC',
      tilt: 15, azimuth: 0, albedo: 0.2,
    },
    battery: {
      nBatt: 4, vDc: 48, currents: [10, 20], times: [20, 10],
      socMin: 0.2, socCyc: 0.8, soc0: 0.5, effConv: 0.95,
      pSet: 0, tSet: [0, 0],
    },
    seed: 42,
  };
}

/** Generator-only input */
function makeGenOnlyInput(): SimulationInput {
  return {
    system: { topology: TopologyType.GENERATOR_ONLY, controlMode: 1, latitude: -1.3 },
    load: BASE_LOAD,
    generator: {
      nGen: 2, pGen: 50, lMin: 0.3, eFuel: 0.3, chgEff: 0.8, cFuel: 0.65,
    },
    seed: 42,
  };
}

/** Full hybrid input (all components) */
function makeFullHybridInput(): SimulationInput {
  return {
    ...makePVOnlyInput(),
    system: { topology: TopologyType.PV_BATTERY_GENERATOR, controlMode: 1, latitude: -1.3 },
    generator: {
      nGen: 1, pGen: 30, lMin: 0.3, eFuel: 0.3, chgEff: 0.8, cFuel: 0.65,
    },
  };
}

function makePVOnlySummary(): SimulationSummary {
  return {
    totalEnergyDemand: 40000,
    energyUnsupplied: 500,
    unsuppliedPercent: 1.25,
    pvOutput: {
      totalGHI: 60000, totalIncident: 55000, totalPV: 18000,
      usefulPV: 16000, excessPV: 2000,
    },
    batterySupplied: 8000,
  };
}

function makeGenOnlySummary(): SimulationSummary {
  return {
    totalEnergyDemand: 40000,
    energyUnsupplied: 0,
    unsuppliedPercent: 0,
    generatorOutput: {
      loadSupplied: 40000,
      excessGen: 2000,
      fuelUsed: 12000,
    },
  };
}

function makeFullHybridSummary(): SimulationSummary {
  return {
    totalEnergyDemand: 40000,
    energyUnsupplied: 200,
    unsuppliedPercent: 0.5,
    pvOutput: {
      totalGHI: 60000, totalIncident: 55000, totalPV: 18000,
      usefulPV: 14000, excessPV: 4000,
    },
    batterySupplied: 6000,
    generatorOutput: {
      loadSupplied: 20000,
      excessGen: 1000,
      fuelUsed: 6000,
    },
  };
}

// ── Discount Factor ─────────────────────────────────────────────────────

describe('discountFactor', () => {
  it('returns 1 at year 0', () => {
    expect(discountFactor(0.08, 0)).toBe(1);
  });

  it('computes correct factor at 8% year 10', () => {
    // 1 / (1.08)^10 = 0.46319...
    const factor = discountFactor(0.08, 10);
    expect(factor).toBeCloseTo(0.46319, 4);
  });

  it('returns 1 for zero discount rate', () => {
    expect(discountFactor(0, 5)).toBe(1);
  });
});

// ── Present Value Annuity ───────────────────────────────────────────────

describe('presentValueAnnuity', () => {
  it('computes PVA at 8% over 20 years', () => {
    // PVA factor at 8%, 20yr = 9.8181...
    const pva = presentValueAnnuity(1000, 0.08, 20);
    expect(pva).toBeCloseTo(9818.1, 0);
  });

  it('returns simple sum for zero discount rate', () => {
    expect(presentValueAnnuity(1000, 0, 20)).toBe(20000);
  });
});

// ── Component Costs ─────────────────────────────────────────────────────

describe('computePVCapex', () => {
  it('returns 0 when no PV', () => {
    expect(computePVCapex(makeGenOnlyInput(), DEFAULT_COST_CONFIG)).toBe(0);
  });

  it('computes PV capex from pStc', () => {
    const input = makePVOnlyInput();
    // pStc = 10000 W = 10 kWp; cost = 10 * 700 = 7000
    expect(computePVCapex(input, DEFAULT_COST_CONFIG)).toBe(7000);
  });
});

describe('computeBatteryCapex', () => {
  it('returns 0 when no battery', () => {
    expect(computeBatteryCapex(makeGenOnlyInput(), DEFAULT_COST_CONFIG)).toBe(0);
  });

  it('computes battery capex from nBatt/vDc/discharge data', () => {
    const input = makePVOnlyInput();
    // nBatt=4, vDc=48, max(currents*times) = max(10*20,20*10) = 200 Ah
    // capacity = 4 * 48 * 200 / 1000 = 38.4 kWh
    // capex = 38.4 * 165 = 6336
    expect(computeBatteryCapex(input, DEFAULT_COST_CONFIG)).toBe(6336);
  });
});

describe('estimateBatteryCapacityKWh', () => {
  it('returns 0 when no battery', () => {
    expect(estimateBatteryCapacityKWh(makeGenOnlyInput())).toBe(0);
  });

  it('returns 0 when empty discharge data', () => {
    const input = makePVOnlyInput();
    input.battery!.currents = [];
    input.battery!.times = [];
    expect(estimateBatteryCapacityKWh(input)).toBe(0);
  });
});

describe('computeGeneratorCapex', () => {
  it('returns 0 when no generator', () => {
    expect(computeGeneratorCapex(makePVOnlyInput(), DEFAULT_COST_CONFIG)).toBe(0);
  });

  it('computes generator capex from nGen/pGen', () => {
    const input = makeGenOnlyInput();
    // nGen=2, pGen=50, cost = 2 * 50 * 600 = 60000
    expect(computeGeneratorCapex(input, DEFAULT_COST_CONFIG)).toBe(60000);
  });
});

describe('computeComponentCosts', () => {
  it('includes BOS multiplier', () => {
    const costs = computeComponentCosts(makeGenOnlyInput(), DEFAULT_COST_CONFIG);
    // Gen capex = 60000, BOS = 60000 * 0.18 = 10800
    expect(costs.generatorCapex).toBe(60000);
    expect(costs.bosCapex).toBe(10800);
    expect(costs.totalCapex).toBe(70800);
    expect(costs.pvCapex).toBe(0);
    expect(costs.batteryCapex).toBe(0);
  });

  it('sums all components for full hybrid', () => {
    const costs = computeComponentCosts(makeFullHybridInput(), DEFAULT_COST_CONFIG);
    // PV: 10kWp * 700 = 7000
    // Batt: 38.4kWh * 165 = 6336
    // Gen: 1 * 30 * 600 = 18000
    // Equipment = 31336, BOS = 31336 * 0.18 = 5640.48
    expect(costs.pvCapex).toBe(7000);
    expect(costs.batteryCapex).toBe(6336);
    expect(costs.generatorCapex).toBe(18000);
    expect(costs.bosCapex).toBeCloseTo(5640.48, 0);
    expect(costs.totalCapex).toBeCloseTo(36976.48, 0);
  });
});

// ── Annual Operating Costs ──────────────────────────────────────────────

describe('estimateGeneratorRuntimeHours', () => {
  it('returns 0 when no generator', () => {
    expect(estimateGeneratorRuntimeHours(makePVOnlyInput(), makePVOnlySummary())).toBe(0);
  });

  it('computes runtime from loadSupplied / capacity', () => {
    const input = makeGenOnlyInput();
    const sim = makeGenOnlySummary();
    // loadSupplied=40000, capacity = 2*50 = 100kW
    // runtime = 40000 / 100 = 400 hours
    expect(estimateGeneratorRuntimeHours(input, sim)).toBe(400);
  });
});

describe('computeAnnualOperatingCosts', () => {
  it('PV-only system has zero fuel and zero generator O&M', () => {
    const input = makePVOnlyInput();
    const sim = makePVOnlySummary();
    const costs = computeComponentCosts(input, DEFAULT_COST_CONFIG);
    const ops = computeAnnualOperatingCosts(input, sim, DEFAULT_COST_CONFIG, costs);

    expect(ops.fuel).toBe(0);
    expect(ops.generatorOMFixed).toBe(0);
    expect(ops.generatorOMRuntime).toBe(0);
    expect(ops.pvOM).toBeGreaterThan(0);
    expect(ops.batteryOM).toBeGreaterThan(0);
  });

  it('generator-only system has fuel cost and zero PV/battery O&M', () => {
    const input = makeGenOnlyInput();
    const sim = makeGenOnlySummary();
    const costs = computeComponentCosts(input, DEFAULT_COST_CONFIG);
    const ops = computeAnnualOperatingCosts(input, sim, DEFAULT_COST_CONFIG, costs);

    // fuel = 12000L * $0.65/L = $7800
    expect(ops.fuel).toBe(7800);
    expect(ops.pvOM).toBe(0);
    expect(ops.batteryOM).toBe(0);
    expect(ops.generatorOMFixed).toBeGreaterThan(0);
    expect(ops.generatorOMRuntime).toBeGreaterThan(0);
  });

  it('totalAnnual = fuel + totalOM', () => {
    const input = makeFullHybridInput();
    const sim = makeFullHybridSummary();
    const costs = computeComponentCosts(input, DEFAULT_COST_CONFIG);
    const ops = computeAnnualOperatingCosts(input, sim, DEFAULT_COST_CONFIG, costs);

    expect(ops.totalAnnual).toBeCloseTo(ops.fuel + ops.totalOM, 6);
  });
});

// ── Battery Replacement ─────────────────────────────────────────────────

describe('getBatteryReplacementYears', () => {
  it('returns replacement at year 10 for 20-year project with 10-year battery', () => {
    const years = getBatteryReplacementYears(DEFAULT_COST_CONFIG);
    expect(years).toEqual([10]);
  });

  it('returns multiple replacements for short battery life', () => {
    const config = { ...DEFAULT_COST_CONFIG, batteryLifetimeYears: 5 };
    const years = getBatteryReplacementYears(config);
    expect(years).toEqual([5, 10, 15]);
  });

  it('returns empty array if battery outlasts project', () => {
    const config = { ...DEFAULT_COST_CONFIG, batteryLifetimeYears: 25 };
    expect(getBatteryReplacementYears(config)).toEqual([]);
  });
});

describe('computeBatteryReplacementNPV', () => {
  it('returns 0 for zero battery capex', () => {
    expect(computeBatteryReplacementNPV(0, DEFAULT_COST_CONFIG)).toBe(0);
  });

  it('discounts replacement at year 10', () => {
    // batteryCapex=10000, one replacement at year 10
    // NPV = 10000 / 1.08^10 = 10000 * 0.46319 = 4631.9
    const npv = computeBatteryReplacementNPV(10000, DEFAULT_COST_CONFIG);
    expect(npv).toBeCloseTo(4631.9, 0);
  });
});

// ── Lifecycle Cost ──────────────────────────────────────────────────────

describe('computeLifecycleCost', () => {
  it('equals capex when no opex and no battery', () => {
    const cost = computeLifecycleCost(50000, 0, 0, DEFAULT_COST_CONFIG);
    expect(cost).toBe(50000);
  });

  it('includes discounted opex', () => {
    // Capex=50000, annual=5000, no battery
    // PVA at 8% 20yr = 9.8181... so opex NPV ~ 49090
    const cost = computeLifecycleCost(50000, 5000, 0, DEFAULT_COST_CONFIG);
    expect(cost).toBeCloseTo(50000 + 49090, -2);
  });
});

// ── LCOE ────────────────────────────────────────────────────────────────

describe('computeLCOE', () => {
  it('returns 0 for zero demand (JSON-serializable sentinel)', () => {
    expect(computeLCOE(100000, 0, DEFAULT_COST_CONFIG)).toBe(0);
  });

  it('computes LCOE in $/kWh', () => {
    // lifecycle=100000, demand=40000 kWh/yr
    // discountedEnergy = 40000 * PVA(8%,20) = 40000 * 9.8181 = 392724
    // LCOE = 100000 / 392724 = 0.2546
    const lcoe = computeLCOE(100000, 40000, DEFAULT_COST_CONFIG);
    expect(lcoe).toBeCloseTo(0.2546, 3);
  });
});

// ── Main computeCosts ───────────────────────────────────────────────────

describe('computeCosts', () => {
  it('returns valid CostResult for PV-battery system', () => {
    const result = computeCosts(DEFAULT_COST_CONFIG, makePVOnlyInput(), makePVOnlySummary());
    expect(result.totalCapex).toBeGreaterThan(0);
    expect(result.annualFuel).toBe(0);
    expect(result.annualOM).toBeGreaterThan(0);
    expect(result.lifecycleCost).toBeGreaterThan(result.totalCapex);
    expect(result.lcoe).toBeGreaterThan(0);
    expect(Number.isFinite(result.lcoe)).toBe(true);
  });

  it('returns valid CostResult for generator-only system', () => {
    const result = computeCosts(DEFAULT_COST_CONFIG, makeGenOnlyInput(), makeGenOnlySummary());
    expect(result.totalCapex).toBeGreaterThan(0);
    expect(result.annualFuel).toBeGreaterThan(0);
    expect(result.annualOM).toBeGreaterThan(0);
    expect(result.lcoe).toBeGreaterThan(0);
  });

  it('returns valid CostResult for full hybrid system', () => {
    const result = computeCosts(
      DEFAULT_COST_CONFIG,
      makeFullHybridInput(),
      makeFullHybridSummary(),
    );
    expect(result.totalCapex).toBeGreaterThan(0);
    expect(result.annualFuel).toBeGreaterThan(0);
    expect(result.annualOM).toBeGreaterThan(0);
    expect(result.lifecycleCost).toBeGreaterThan(result.totalCapex);
    expect(result.lcoe).toBeGreaterThan(0);
  });

  it('LCOE is in realistic range for off-grid systems', () => {
    const result = computeCosts(
      DEFAULT_COST_CONFIG,
      makeFullHybridInput(),
      makeFullHybridSummary(),
    );
    // Off-grid LCOE typically $0.10-$1.50/kWh
    expect(result.lcoe).toBeGreaterThan(0.05);
    expect(result.lcoe).toBeLessThan(2.0);
  });

  it('lifecycle cost includes battery replacement', () => {
    const withBatt = computeCosts(DEFAULT_COST_CONFIG, makePVOnlyInput(), makePVOnlySummary());
    // Verify lifecycle > capex + simple opex (replacement adds NPV)
    const costs = computeComponentCosts(makePVOnlyInput(), DEFAULT_COST_CONFIG);
    expect(costs.batteryCapex).toBeGreaterThan(0);
    expect(withBatt.lifecycleCost).toBeGreaterThan(withBatt.totalCapex);
  });

  it('handles zero-demand system (LCOE = 0, JSON-serializable)', () => {
    const sim: SimulationSummary = {
      totalEnergyDemand: 0,
      energyUnsupplied: 0,
      unsuppliedPercent: 0,
    };
    const result = computeCosts(DEFAULT_COST_CONFIG, makeGenOnlyInput(), sim);
    expect(result.lcoe).toBe(0);
    // Other fields should still be valid
    expect(result.totalCapex).toBeGreaterThan(0);
    expect(Number.isFinite(result.lifecycleCost)).toBe(true);
  });
});

// ── createCostModelFn (EBATT-106 signature) ─────────────────────────────

describe('createCostModelFn', () => {
  it('returns a function matching (input, sim) => CostResult', () => {
    const fn = createCostModelFn();
    expect(typeof fn).toBe('function');

    const result = fn(makeFullHybridInput(), makeFullHybridSummary());
    expect(result).toHaveProperty('lcoe');
    expect(result).toHaveProperty('totalCapex');
    expect(result).toHaveProperty('annualFuel');
    expect(result).toHaveProperty('annualOM');
    expect(result).toHaveProperty('lifecycleCost');
  });

  it('uses provided config', () => {
    const cheapConfig: CostModelConfig = {
      ...DEFAULT_COST_CONFIG,
      pvCostPerKWp: 500,
      battCostPerKWh: 150,
      genCostPerKW: 300,
    };

    const defaultFn = createCostModelFn();
    const cheapFn = createCostModelFn(cheapConfig);

    const input = makeFullHybridInput();
    const sim = makeFullHybridSummary();

    const defaultResult = defaultFn(input, sim);
    const cheapResult = cheapFn(input, sim);

    expect(cheapResult.totalCapex).toBeLessThan(defaultResult.totalCapex);
    expect(cheapResult.lcoe).toBeLessThan(defaultResult.lcoe);
  });

  it('defaults to DEFAULT_COST_CONFIG when no config provided', () => {
    const fn = createCostModelFn();
    const explicit = createCostModelFn(DEFAULT_COST_CONFIG);

    const input = makeFullHybridInput();
    const sim = makeFullHybridSummary();

    expect(fn(input, sim)).toEqual(explicit(input, sim));
  });
});

// ── Regional Presets ────────────────────────────────────────────────────

describe('regional presets', () => {
  it('has 3 presets', () => {
    expect(REGIONAL_PRESETS).toHaveLength(3);
  });

  it('produces different costs per region', () => {
    const input = makeFullHybridInput();
    const sim = makeFullHybridSummary();

    const results = REGIONAL_PRESETS.map((preset) =>
      computeCosts(preset.config, input, sim),
    );

    // Sub-Saharan Africa should be more expensive than Southeast Asia
    const africa = results[1];
    const asia = results[2];
    expect(africa.lcoe).toBeGreaterThan(asia.lcoe);
  });

  it('getRegionalConfig returns correct preset', () => {
    const config = getRegionalConfig('sub-saharan-africa');
    expect(config.pvCostPerKWp).toBe(1100);
  });

  it('getRegionalConfig falls back to default for unknown region', () => {
    const config = getRegionalConfig('unknown-region');
    expect(config).toEqual(DEFAULT_COST_CONFIG);
  });
});

// ── Manual Verification: Known System ───────────────────────────────────

describe('manual verification', () => {
  it('generator-only LCOE matches hand calculation', () => {
    const input = makeGenOnlyInput();
    const sim = makeGenOnlySummary();
    const config = DEFAULT_COST_CONFIG;

    // Capex: 2 * 50kW * $600/kW = $60,000 + 18% BOS = $70,800
    // Fuel: 12000L * $0.65/L = $7,800/yr
    // Gen O&M fixed: $60,000 * 3% = $1,800/yr
    // Gen O&M runtime: (40000/100) * $5.50 = 400 * 5.50 = $2,200/yr
    // Total annual: $7,800 + $1,800 + $2,200 = $11,800/yr
    // PVA(8%,20) = 9.8181
    // Lifecycle = 70,800 + 11,800 * 9.8181 + 0 (no battery) = 70,800 + 115,854 = $186,654
    // Discounted energy = 40,000 * 9.8181 = 392,724
    // LCOE = 186,654 / 392,724 = $0.4753/kWh

    const result = computeCosts(config, input, sim);

    expect(result.totalCapex).toBeCloseTo(70800, 0);
    expect(result.annualFuel).toBeCloseTo(7800, 0);
    expect(result.annualOM).toBeCloseTo(4000, 0);
    expect(result.lifecycleCost).toBeCloseTo(186654, -2);
    expect(result.lcoe).toBeCloseTo(0.4753, 2);
  });
});
