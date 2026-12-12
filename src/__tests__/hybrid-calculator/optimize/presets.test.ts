/**
 * EBATT-108 Sprint 1 — Optimization Presets Tests
 */

import { describe, it, expect } from 'vitest';
import {
  buildOptimizerConfig,
  DEFAULT_CONSTRAINTS,
} from '@/lib/hybrid-calculator/optimizer/presets';
import type { OptimizationPreset } from '@/lib/hybrid-calculator/optimizer/presets';
import { DEFAULT_COST_CONFIG } from '@/lib/hybrid-calculator/cost-model';
import type { SimulationInput } from '@/lib/hybrid-calculator/engine/types';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';

const BASE_INPUT: SimulationInput = {
  system: {
    topology: TopologyType.PV_BATTERY_GENERATOR,
    controlMode: 1,
    latitude: 0,
  },
  load: {
    summerLoad: new Array(24).fill(10),
    winterLoad: new Array(24).fill(8),
    summerSigma: 0.1,
    winterSigma: 0.1,
    hemisphere: 'north',
  },
  pv: {
    monthlyKtm: new Array(12).fill(0.5),
    ambientTemp: new Array(12).fill(25),
    kE: 0.9,
    kM: 0.95,
    pStc: 5000,
    pInv: 5000,
    gamma: -0.004,
    effPv: 0.18,
    pvCoupling: 'DC',
    tilt: 15,
    azimuth: 180,
    albedo: 0.2,
  },
  battery: {
    nBatt: 4,
    vDc: 48,
    currents: [10, 20],
    times: [10, 5],
    socMin: 0.2,
    socCyc: 0.8,
    soc0: 0.5,
    effConv: 0.95,
    pSet: 0,
    tSet: [0, 0],
  },
  generator: {
    nGen: 1,
    pGen: 10,
    lMin: 0.3,
    eFuel: 0.3,
    chgEff: 0.85,
    cFuel: 1.5,
  },
  seed: 42,
};

describe('buildOptimizerConfig', () => {
  const presets: OptimizationPreset[] = ['economy', 'reliability', 'balanced'];

  it.each(presets)('produces valid OptimizerConfig for %s preset', (preset) => {
    const config = buildOptimizerConfig(preset, BASE_INPUT, DEFAULT_COST_CONFIG);

    expect(config.searchSpace.variables.length).toBeGreaterThan(0);
    expect(config.objectives.length).toBeGreaterThanOrEqual(2);
    expect(config.constraints.length).toBeGreaterThan(0);
    expect(config.nsga.populationSize).toBeGreaterThan(0);
    expect(config.nsga.generations).toBeGreaterThan(0);
    expect(config.costModel).toBeDefined();
    expect(config.masterSeed).toBe(42);
  });

  it('search space includes pvPeakKw, nBatt, pGen, controlMode for topology 4', () => {
    const config = buildOptimizerConfig('balanced', BASE_INPUT, DEFAULT_COST_CONFIG);
    const varNames = config.searchSpace.variables.map((v) => v.name);

    expect(varNames).toContain('pvPeakKw');
    expect(varNames).toContain('nBatt');
    expect(varNames).toContain('pGen');
    expect(varNames).toContain('controlMode');
  });

  it('reliability preset uses tighter unsupplied constraint', () => {
    const reliabilityConfig = buildOptimizerConfig('reliability', BASE_INPUT, DEFAULT_COST_CONFIG);
    const economyConfig = buildOptimizerConfig('economy', BASE_INPUT, DEFAULT_COST_CONFIG);

    const reliabilityLimit = reliabilityConfig.constraints.find((c) => c.name === 'maxUnsupplied')?.limit ?? Infinity;
    const economyLimit = economyConfig.constraints.find((c) => c.name === 'maxUnsupplied')?.limit ?? Infinity;

    expect(reliabilityLimit).toBeLessThan(economyLimit);
  });

  it('balanced preset has 3 objectives', () => {
    const config = buildOptimizerConfig('balanced', BASE_INPUT, DEFAULT_COST_CONFIG);
    expect(config.objectives.length).toBe(3);
  });

  it('respects custom constraints including capex budget', () => {
    const config = buildOptimizerConfig('economy', BASE_INPUT, DEFAULT_COST_CONFIG, {
      maxUnsuppliedPercent: 10,
      minRenewableFraction: 0,
      maxCapexBudget: 50000,
    });

    const capexConstraint = config.constraints.find((c) => c.name === 'maxCapex');
    expect(capexConstraint).toBeDefined();
    expect(capexConstraint?.limit).toBe(50000);
  });

  it('omits capex constraint when maxCapexBudget is null', () => {
    const config = buildOptimizerConfig('economy', BASE_INPUT, DEFAULT_COST_CONFIG, {
      ...DEFAULT_CONSTRAINTS,
      maxCapexBudget: null,
    });

    const capexConstraint = config.constraints.find((c) => c.name === 'maxCapex');
    expect(capexConstraint).toBeUndefined();
  });

  it('respects minRenewableFraction constraint', () => {
    const config = buildOptimizerConfig('economy', BASE_INPUT, DEFAULT_COST_CONFIG, {
      maxUnsuppliedPercent: 5,
      minRenewableFraction: 0.3,
      maxCapexBudget: null,
    });

    const renewableConstraint = config.constraints.find((c) => c.name === 'minRenewable');
    expect(renewableConstraint).toBeDefined();
    expect(renewableConstraint?.limit).toBe(0.3);
    expect(renewableConstraint?.operator).toBe('>=');
  });

  it('omits renewable constraint when minRenewableFraction is zero', () => {
    const config = buildOptimizerConfig('economy', BASE_INPUT, DEFAULT_COST_CONFIG, {
      ...DEFAULT_CONSTRAINTS,
      minRenewableFraction: 0,
    });

    const renewableConstraint = config.constraints.find((c) => c.name === 'minRenewable');
    expect(renewableConstraint).toBeUndefined();
  });

  it('search space excludes PV variables for generator-only topology', () => {
    const genOnlyInput: SimulationInput = {
      ...BASE_INPUT,
      system: { ...BASE_INPUT.system, topology: TopologyType.GENERATOR_ONLY },
      pv: undefined,
      battery: undefined,
    };
    const config = buildOptimizerConfig('economy', genOnlyInput, DEFAULT_COST_CONFIG);
    const varNames = config.searchSpace.variables.map((v) => v.name);

    expect(varNames).not.toContain('pvPeakKw');
    expect(varNames).not.toContain('nBatt');
  });
});
