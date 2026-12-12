/**
 * EBATT-106 Sprint 3 — Genetic Operators + Pipeline Tests
 *
 * 10 test cases covering SBX crossover, polynomial mutation, gene decoder,
 * applyGenesToInput, and stageA pipeline.
 */

import { describe, it, expect, vi } from 'vitest';
import { mulberry32 } from '@/lib/hybrid-calculator/engine/prng';
import { crossover, mutate, decodeGenes } from '@/lib/hybrid-calculator/optimizer/operators';
import { applyGenesToInput } from '@/lib/hybrid-calculator/optimizer/evaluate';
import { stageA } from '@/lib/hybrid-calculator/optimizer/pipeline';
import { EvalCache } from '@/lib/hybrid-calculator/optimizer/eval-cache';
import type {
  SearchSpace,
  OptimizerConfig,
  SimulationInput,
} from '@/lib/hybrid-calculator/optimizer/types';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';
vi.mock('server-only', () => ({}));

// ── Test Search Space ──────────────────────────────────────────────────────

const testSpace: SearchSpace = {
  variables: [
    { type: 'continuous', name: 'pvPeakKw', min: 1, max: 50 },
    { type: 'integer', name: 'nBatt', min: 2, max: 20, step: 2 },
    { type: 'categorical', name: 'pvCoupling', values: ['AC', 'DC'] },
  ],
};

const continuousOnlySpace: SearchSpace = {
  variables: [
    { type: 'continuous', name: 'pvPeakKw', min: 0, max: 100 },
    { type: 'continuous', name: 'pGen', min: 5, max: 50 },
  ],
};

// ── Minimal SimulationInput for pipeline tests ─────────────────────────────

const baseInput: SimulationInput = {
  system: { topology: TopologyType.PV_BATTERY, controlMode: 1, latitude: -26.2 },
  load: {
    summerLoad: Array(24).fill(5),
    winterLoad: Array(24).fill(4),
    summerSigma: 0.5,
    winterSigma: 0.4,
    hemisphere: 'south',
  },
  pv: {
    pStc: 5000,
    pInv: 5000,
    kE: 0.9,
    kM: 0.95,
    gamma: -0.004,
    effPv: 0.85,
    pvCoupling: 'AC',
    tilt: 25,
    azimuth: 0,
    albedo: 0.2,
    monthlyKtm: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5],
    ambientTemp: [25, 25, 25, 25, 20, 18, 17, 18, 20, 22, 24, 25],
  },
  battery: {
    nBatt: 4,
    vDc: 48,
    currents: [10, 20, 40],
    times: [20, 10, 5],
    socMin: 0.3,
    socCyc: 0.8,
    soc0: 0.5,
    effConv: 0.95,
    pSet: 0,
    tSet: [0, 0],
  },
  seed: 42,
};

// ── Tests ───────────────────────────────────────────────────────────────────

describe('EBATT-106 Sprint 3: Genetic Operators', () => {
  it('SBX children within parent bounds for continuous variables', () => {
    const rng = mulberry32(123);
    const p1 = [10, 8, 'AC'] as (number | string)[];
    const p2 = [40, 14, 'DC'] as (number | string)[];

    const [c1, c2] = crossover(p1, p2, testSpace, 20, rng);

    // Continuous variable (index 0) should be within [1, 50]
    expect(c1[0]).toBeGreaterThanOrEqual(1);
    expect(c1[0]).toBeLessThanOrEqual(50);
    expect(c2[0]).toBeGreaterThanOrEqual(1);
    expect(c2[0]).toBeLessThanOrEqual(50);
  });

  it('SBX identical parents produce identical children', () => {
    const rng = mulberry32(456);
    const p = [25, 10, 'AC'] as (number | string)[];

    const [c1, c2] = crossover(p, [...p], testSpace, 20, rng);

    expect(c1[0]).toBeCloseTo(25, 10);
    expect(c2[0]).toBeCloseTo(25, 10);
  });

  it('SBX high eta produces children clustering near parents', () => {
    const parent1 = [20, 30] as (number | string)[];
    const parent2 = [80, 10] as (number | string)[];
    const highEta = 100;

    let closeCount = 0;
    const runs = 100;

    for (let i = 0; i < runs; i++) {
      const rng = mulberry32(i);
      const [c1] = crossover(parent1, parent2, continuousOnlySpace, highEta, rng);
      const midpoint = ((parent1[0] as number) + (parent2[0] as number)) / 2;
      const range = Math.abs((parent1[0] as number) - (parent2[0] as number));
      if (Math.abs((c1[0] as number) - midpoint) < range * 0.6) closeCount++;
    }

    // With eta=100, >80% of children should cluster near parents
    expect(closeCount).toBeGreaterThan(80);
  });

  it('Polynomial mutation keeps continuous values within bounds', () => {
    const rng = mulberry32(789);
    const genes: (number | string)[] = [50, 10, 'AC'];

    for (let i = 0; i < 100; i++) {
      const g = [...genes] as (number | string)[];
      mutate(g, testSpace, 20, 1.0, mulberry32(i));
      expect(g[0]).toBeGreaterThanOrEqual(1);
      expect(g[0]).toBeLessThanOrEqual(50);
    }
  });

  it('Integer-step mutation produces values on step boundaries', () => {
    const space: SearchSpace = {
      variables: [
        { type: 'integer', name: 'nBatt', min: 2, max: 20, step: 4 },
      ],
    };

    for (let i = 0; i < 50; i++) {
      const genes: (number | string)[] = [10];
      mutate(genes, space, 20, 1.0, mulberry32(i));
      const val = genes[0] as number;
      expect(val).toBeGreaterThanOrEqual(2);
      expect(val).toBeLessThanOrEqual(20);
      expect((val - 2) % 4).toBe(0); // On step boundary relative to min
    }
  });

  it('Categorical mutation picks from allowed values', () => {
    const space: SearchSpace = {
      variables: [
        { type: 'categorical', name: 'mode', values: ['A', 'B', 'C'] },
      ],
    };

    for (let i = 0; i < 50; i++) {
      const genes: (number | string)[] = ['A'];
      mutate(genes, space, 20, 1.0, mulberry32(i));
      expect(['A', 'B', 'C']).toContain(genes[0]);
    }
  });

  it('decodeGenes maps variable names correctly', () => {
    const genes: (number | string)[] = [25.5, 8, 'DC'];
    const decoded = decodeGenes(genes, testSpace);

    expect(decoded).toEqual({
      pvPeakKw: 25.5,
      nBatt: 8,
      pvCoupling: 'DC',
    });
  });

  it('applyGenesToInput overrides correct fields', () => {
    const decoded = { pvPeakKw: 30, nBatt: 12, pvCoupling: 'DC' as const };
    const result = applyGenesToInput(baseInput, decoded);

    expect(result.pv!.pStc).toBe(30000); // kWp × 1000
    expect(result.battery!.nBatt).toBe(12);
    expect(result.pv!.pvCoupling).toBe('DC');
    // Original should be unchanged
    expect(baseInput.pv!.pStc).toBe(5000);
    expect(baseInput.battery!.nBatt).toBe(4);
  });
});

describe('EBATT-106 Sprint 3: Pipeline', () => {
  it('stageA returns at most populationSize individuals', () => {
    // Mock runSimulation to avoid full 8760-step simulation in tests
    vi.mock('@/lib/hybrid-calculator/engine', () => ({
      runSimulation: (input: SimulationInput) => ({
        summary: {
          totalEnergyDemand: 40000,
          energyUnsupplied: 5000 * (1 - Math.random() * 0.5),
          unsuppliedPercent: 12,
          pvOutput: { totalGHI: 1800, totalIncident: 1600, totalPV: 8000, usefulPV: 7000, excessPV: 1000 },
          batterySupplied: 3000,
        },
        hourlyLoad: Array(8760).fill(5000),
        topology: { id: 3, name: 'PV-Battery' },
      }),
      mulberry32: (seed: number) => {
        // Re-export actual mulberry32
        let s = seed >>> 0;
        return (): number => {
          s = (s + 0x6d2b79f5) | 0;
          let t = Math.imul(s ^ (s >>> 15), 1 | s);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
      },
    }));

    const smallSpace: SearchSpace = {
      variables: [
        { type: 'continuous', name: 'pvPeakKw', min: 5, max: 20 },
        { type: 'integer', name: 'nBatt', min: 2, max: 10, step: 2 },
      ],
    };

    const config: OptimizerConfig = {
      searchSpace: smallSpace,
      objectives: [
        {
          name: 'unsupplied',
          direction: 'minimize',
          extract: (sim) => sim.unsuppliedPercent,
        },
        {
          name: 'pvSize',
          direction: 'minimize',
          extract: (sim) => sim.pvOutput?.totalPV ?? 0,
        },
      ],
      constraints: [],
      nsga: {
        populationSize: 10,
        generations: 3,
        crossoverEta: 20,
        mutationEta: 20,
        crossoverProbability: 0.9,
        mutationProbability: 0.5,
      },
      sampling: { samplesPerCombo: 5 },
      validation: { numSeeds: 5, maxSolutions: 10 },
      masterSeed: 42,
    };

    const cache = new EvalCache();
    const rng = mulberry32(config.masterSeed);

    const result = stageA(config, baseInput, cache, rng);

    expect(result.length).toBeLessThanOrEqual(config.nsga.populationSize);
    expect(result.length).toBeGreaterThan(0);
  });

  it('stageA feasible individuals have totalViolation === 0', () => {
    const smallSpace: SearchSpace = {
      variables: [
        { type: 'continuous', name: 'pvPeakKw', min: 5, max: 20 },
      ],
    };

    const config: OptimizerConfig = {
      searchSpace: smallSpace,
      objectives: [
        {
          name: 'unsupplied',
          direction: 'minimize',
          extract: (sim) => sim.unsuppliedPercent,
        },
      ],
      constraints: [
        {
          name: 'maxUnsupplied',
          extract: (sim) => sim.unsuppliedPercent,
          operator: '<=',
          limit: 15,
        },
      ],
      nsga: {
        populationSize: 10,
        generations: 2,
        crossoverEta: 20,
        mutationEta: 20,
        crossoverProbability: 0.9,
        mutationProbability: 0.5,
      },
      sampling: { samplesPerCombo: 10 },
      validation: { numSeeds: 5, maxSolutions: 10 },
      masterSeed: 99,
    };

    const cache = new EvalCache();
    const rng = mulberry32(config.masterSeed);

    const result = stageA(config, baseInput, cache, rng);

    for (const ind of result) {
      if (ind.feasible) {
        expect(ind.totalViolation).toBe(0);
      }
    }
  });
});
