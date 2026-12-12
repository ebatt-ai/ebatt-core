/**
 * Cost Analysis API + Sprint 1 Fix Tests — EBATT-107 Sprint 2
 *
 * Tests cover:
 * - Zod schema validation for cost analysis requests
 * - Sprint 1 fixes: W_PER_KW renamed, batteryCapacityKwhOverride, genOMPerHour calibrated, LCOE zero guard
 * - Cost model with regional presets and config overrides
 */

import { describe, it, expect } from 'vitest';
import { costAnalysisRequestSchema } from '@/lib/hybrid-calculator/cost-model/schemas';
import {
  computeCosts,
  computeBatteryCapex,
  computeLCOE,
  DEFAULT_COST_CONFIG,
  getRegionalConfig,
  REGIONAL_PRESETS,
  getBatteryReplacementYears,
  computeComponentCosts,
  computeAnnualOperatingCosts,
} from '@/lib/hybrid-calculator/cost-model';
import type { CostModelConfig } from '@/lib/hybrid-calculator/cost-model';
import type { SimulationInput, SimulationSummary } from '@/lib/hybrid-calculator/engine/types';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';

// ── Test Fixtures ───────────────────────────────────────────────────────

const BASE_LOAD = {
  summerLoad: Array(24).fill(5),
  winterLoad: Array(24).fill(4),
  summerSigma: 0.5,
  winterSigma: 0.4,
  hemisphere: 'north' as const,
};

function makeFullHybridInput(): SimulationInput {
  return {
    system: { topology: TopologyType.PV_BATTERY_GENERATOR, controlMode: 1, latitude: -1.3 },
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
    generator: {
      nGen: 1, pGen: 30, lMin: 0.3, eFuel: 0.3, chgEff: 0.8, cFuel: 0.65,
    },
    seed: 42,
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

// ── Zod Schema Validation ──────────────────────────────────────────────

describe('costAnalysisRequestSchema', () => {
  it('accepts valid request with only simulationId', () => {
    const result = costAnalysisRequestSchema.safeParse({
      simulationId: 'sim-123',
    });
    expect(result.success).toBe(true);
  });

  it('rejects empty simulationId', () => {
    const result = costAnalysisRequestSchema.safeParse({
      simulationId: '',
    });
    expect(result.success).toBe(false);
  });

  it('rejects missing simulationId', () => {
    const result = costAnalysisRequestSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it('accepts optional regionId', () => {
    const result = costAnalysisRequestSchema.safeParse({
      simulationId: 'sim-123',
      regionId: 'sub-saharan-africa',
    });
    expect(result.success).toBe(true);
  });

  it('accepts configOverrides with partial CostModelConfig', () => {
    const result = costAnalysisRequestSchema.safeParse({
      simulationId: 'sim-123',
      configOverrides: {
        pvCostPerKWp: 800,
        discountRate: 0.06,
      },
    });
    expect(result.success).toBe(true);
  });

  it('rejects invalid configOverrides (negative pvCostPerKWp)', () => {
    const result = costAnalysisRequestSchema.safeParse({
      simulationId: 'sim-123',
      configOverrides: {
        pvCostPerKWp: -100,
      },
    });
    expect(result.success).toBe(false);
  });

  it('accepts batteryCapacityKwhOverride in configOverrides', () => {
    const result = costAnalysisRequestSchema.safeParse({
      simulationId: 'sim-123',
      configOverrides: {
        batteryCapacityKwhOverride: 50.5,
      },
    });
    expect(result.success).toBe(true);
  });

  it('rejects discount rate > 1', () => {
    const result = costAnalysisRequestSchema.safeParse({
      simulationId: 'sim-123',
      configOverrides: { discountRate: 1.5 },
    });
    expect(result.success).toBe(false);
  });
});

// ── Sprint 1 Fix: LCOE Zero-Demand Guard ───────────────────────────────

describe('LCOE zero-demand guard', () => {
  it('returns 0 (not Infinity) for zero demand', () => {
    const lcoe = computeLCOE(100000, 0, DEFAULT_COST_CONFIG);
    expect(lcoe).toBe(0);
    // Verify it's JSON-serializable
    expect(JSON.stringify({ lcoe })).toBe('{"lcoe":0}');
  });

  it('returns 0 for negative demand', () => {
    expect(computeLCOE(100000, -100, DEFAULT_COST_CONFIG)).toBe(0);
  });

  it('computeCosts returns 0 LCOE for zero-demand system', () => {
    const sim: SimulationSummary = {
      totalEnergyDemand: 0,
      energyUnsupplied: 0,
      unsuppliedPercent: 0,
    };
    const result = computeCosts(DEFAULT_COST_CONFIG, makeFullHybridInput(), sim);
    expect(result.lcoe).toBe(0);
    // Must be JSON-serializable (Infinity would serialize to null)
    const parsed = JSON.parse(JSON.stringify(result));
    expect(parsed.lcoe).toBe(0);
  });
});

// ── Sprint 1 Fix: batteryCapacityKwhOverride ───────────────────────────

describe('batteryCapacityKwhOverride', () => {
  it('uses override when provided', () => {
    const config: CostModelConfig = {
      ...DEFAULT_COST_CONFIG,
      batteryCapacityKwhOverride: 100,
    };
    const capex = computeBatteryCapex(makeFullHybridInput(), config);
    // 100 kWh * $165/kWh = $16,500
    expect(capex).toBe(16500);
  });

  it('falls back to estimation when override is undefined', () => {
    const capex = computeBatteryCapex(makeFullHybridInput(), DEFAULT_COST_CONFIG);
    // nBatt=4, vDc=48, max(10*20,20*10)=200Ah → 4*48*200/1000 = 38.4 kWh
    // 38.4 * 165 = 6336
    expect(capex).toBe(6336);
  });

  it('falls back to estimation when override is 0', () => {
    const config: CostModelConfig = {
      ...DEFAULT_COST_CONFIG,
      batteryCapacityKwhOverride: 0,
    };
    const capex = computeBatteryCapex(makeFullHybridInput(), config);
    expect(capex).toBe(6336);
  });

  it('falls back to estimation when override is negative', () => {
    const config: CostModelConfig = {
      ...DEFAULT_COST_CONFIG,
      batteryCapacityKwhOverride: -10,
    };
    const capex = computeBatteryCapex(makeFullHybridInput(), config);
    expect(capex).toBe(6336);
  });
});

// ── Sprint 1 Fix: genOMPerHour Calibration ─────────────────────────────

describe('genOMPerHour calibration', () => {
  it('DEFAULT_COST_CONFIG has genOMPerHour = 5.50', () => {
    expect(DEFAULT_COST_CONFIG.genOMPerHour).toBe(5.50);
  });

  it('all 3 regional presets have calibrated genOMPerHour', () => {
    for (const preset of REGIONAL_PRESETS) {
      expect(preset.config.genOMPerHour).toBeGreaterThanOrEqual(3.0);
      expect(preset.config.genOMPerHour).toBeLessThanOrEqual(10.0);
    }
  });

  it('sub-saharan-africa has higher genOMPerHour than southeast-asia', () => {
    const ssa = getRegionalConfig('sub-saharan-africa');
    const sea = getRegionalConfig('southeast-asia');
    expect(ssa.genOMPerHour).toBeGreaterThan(sea.genOMPerHour);
  });
});

// ── Config Override Merging ─────────────────────────────────────────────

describe('config override merging', () => {
  it('regional config + override produces merged result', () => {
    const baseConfig = getRegionalConfig('sub-saharan-africa');
    const overrides = { pvCostPerKWp: 500 };
    const merged: CostModelConfig = { ...baseConfig, ...overrides };

    expect(merged.pvCostPerKWp).toBe(500);
    // Other fields from SSA preset
    expect(merged.discountRate).toBe(0.10);
    expect(merged.bosMultiplier).toBe(0.25);
  });

  it('override only affects specified fields', () => {
    const base = getRegionalConfig('global');
    const merged: CostModelConfig = { ...base, discountRate: 0.12 };

    expect(merged.discountRate).toBe(0.12);
    expect(merged.pvCostPerKWp).toBe(base.pvCostPerKWp);
    expect(merged.genOMPerHour).toBe(base.genOMPerHour);
  });
});

// ── Full Cost Analysis Flow ─────────────────────────────────────────────

describe('full cost analysis flow', () => {
  it('returns complete breakdown for hybrid system', () => {
    const input = makeFullHybridInput();
    const sim = makeFullHybridSummary();
    const config = DEFAULT_COST_CONFIG;

    const costResult = computeCosts(config, input, sim);
    const componentCosts = computeComponentCosts(input, config);
    const annualCosts = computeAnnualOperatingCosts(input, sim, config, componentCosts);
    const replacementYears = getBatteryReplacementYears(config);

    // Verify all fields are present and finite
    expect(Number.isFinite(costResult.lcoe)).toBe(true);
    expect(Number.isFinite(costResult.totalCapex)).toBe(true);
    expect(Number.isFinite(costResult.annualFuel)).toBe(true);
    expect(Number.isFinite(costResult.annualOM)).toBe(true);
    expect(Number.isFinite(costResult.lifecycleCost)).toBe(true);

    expect(componentCosts.pvCapex).toBeGreaterThan(0);
    expect(componentCosts.batteryCapex).toBeGreaterThan(0);
    expect(componentCosts.generatorCapex).toBeGreaterThan(0);
    expect(componentCosts.bosCapex).toBeGreaterThan(0);

    expect(annualCosts.fuel).toBeGreaterThan(0);
    expect(annualCosts.totalAnnual).toBeGreaterThan(0);

    expect(replacementYears).toEqual([10]);
  });

  it('regional preset changes LCOE', () => {
    const input = makeFullHybridInput();
    const sim = makeFullHybridSummary();

    const globalResult = computeCosts(getRegionalConfig('global'), input, sim);
    const ssaResult = computeCosts(getRegionalConfig('sub-saharan-africa'), input, sim);

    // SSA has higher costs → higher LCOE
    expect(ssaResult.lcoe).toBeGreaterThan(globalResult.lcoe);
  });

  it('result is fully JSON-serializable', () => {
    const result = computeCosts(DEFAULT_COST_CONFIG, makeFullHybridInput(), makeFullHybridSummary());
    const json = JSON.stringify(result);
    const parsed = JSON.parse(json);

    expect(parsed.lcoe).toBeCloseTo(result.lcoe, 10);
    expect(parsed.totalCapex).toBe(result.totalCapex);
    expect(parsed.lifecycleCost).toBeCloseTo(result.lifecycleCost, 10);
  });
});
