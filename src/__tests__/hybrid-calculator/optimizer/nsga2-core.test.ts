import { describe, it, expect } from 'vitest';
import {
  nonDominatedSort,
  assignCrowdingDistance,
  tournamentSelect,
} from '@/lib/hybrid-calculator/optimizer/nsga2-core';
import type { Individual, Population } from '@/lib/hybrid-calculator/optimizer/types';

// Wall-clock bounds measure the runner, not the product: meaningful on a known
// machine, meaningless on a shared CI runner (EBATT-391 §1.3a). They must not
// gate merges — the same call EBATT-390 made for the GPU-dependent E2E rows.
// Runs by default; CI sets PERF_ASSERTIONS=off.
const perfIt = process.env.PERF_ASSERTIONS === 'off' ? it.skip : it;

/** Helper: create a minimal Individual with objectives and optional constraint fields */
function makeIndividual(
  objectives: number[],
  opts?: Partial<Individual>
): Individual {
  return {
    genes: [],
    objectives,
    constraintViolations: [],
    totalViolation: 0,
    feasible: true,
    rank: 0,
    crowdingDistance: 0,
    seedsUsed: 1,
    ...opts,
  };
}

describe('nonDominatedSort', () => {
  it('places all non-dominated solutions in a single front', () => {
    // All solutions are Pareto-optimal (minimize both): trade-off curve
    const pop: Population = [
      makeIndividual([1, 4]),
      makeIndividual([2, 3]),
      makeIndividual([3, 2]),
      makeIndividual([4, 1]),
    ];

    const fronts = nonDominatedSort(pop, ['minimize', 'minimize']);

    expect(fronts).toHaveLength(1);
    expect(fronts[0].sort()).toEqual([0, 1, 2, 3]);
    for (const ind of pop) {
      expect(ind.rank).toBe(0);
    }
  });

  it('creates N fronts for a strictly-dominated chain', () => {
    // Each solution dominates the next (minimize both)
    const pop: Population = [
      makeIndividual([1, 1]),
      makeIndividual([2, 2]),
      makeIndividual([3, 3]),
    ];

    const fronts = nonDominatedSort(pop, ['minimize', 'minimize']);

    expect(fronts).toHaveLength(3);
    expect(fronts[0]).toEqual([0]);
    expect(fronts[1]).toEqual([1]);
    expect(fronts[2]).toEqual([2]);
    expect(pop[0].rank).toBe(0);
    expect(pop[1].rank).toBe(1);
    expect(pop[2].rank).toBe(2);
  });

  it('feasible solution dominates infeasible regardless of objectives', () => {
    const pop: Population = [
      makeIndividual([3, 3], { feasible: true }),
      makeIndividual([1, 1], { feasible: false, totalViolation: 0.5 }),
    ];

    const fronts = nonDominatedSort(pop, ['minimize', 'minimize']);

    expect(fronts).toHaveLength(2);
    expect(fronts[0]).toEqual([0]);
    expect(fronts[1]).toEqual([1]);
    expect(pop[0].rank).toBe(0);
    expect(pop[1].rank).toBe(1);
  });

  it('lower violation wins among infeasible solutions', () => {
    const pop: Population = [
      makeIndividual([1, 1], { feasible: false, totalViolation: 0.1 }),
      makeIndividual([1, 1], { feasible: false, totalViolation: 0.5 }),
    ];

    const fronts = nonDominatedSort(pop, ['minimize', 'minimize']);

    expect(fronts).toHaveLength(2);
    expect(fronts[0]).toEqual([0]); // lower violation wins
    expect(fronts[1]).toEqual([1]);
    expect(pop[0].rank).toBe(0);
    expect(pop[1].rank).toBe(1);
  });
});

describe('assignCrowdingDistance', () => {
  it('assigns Infinity to boundary solutions', () => {
    const pop: Population = [
      makeIndividual([1, 5]),
      makeIndividual([3, 3]),
      makeIndividual([5, 1]),
    ];
    const frontIndices = [0, 1, 2];

    assignCrowdingDistance(pop, frontIndices, 2);

    expect(pop[0].crowdingDistance).toBe(Infinity);
    expect(pop[2].crowdingDistance).toBe(Infinity);
  });

  it('assigns finite positive values to interior solutions', () => {
    const pop: Population = [
      makeIndividual([1, 5]),
      makeIndividual([2, 4]),
      makeIndividual([3, 3]),
      makeIndividual([4, 2]),
      makeIndividual([5, 1]),
    ];
    const frontIndices = [0, 1, 2, 3, 4];

    assignCrowdingDistance(pop, frontIndices, 2);

    // Interior solutions should have finite positive distance
    expect(pop[1].crowdingDistance).toBeGreaterThan(0);
    expect(pop[1].crowdingDistance).toBeLessThan(Infinity);
    expect(pop[2].crowdingDistance).toBeGreaterThan(0);
    expect(pop[2].crowdingDistance).toBeLessThan(Infinity);
    expect(pop[3].crowdingDistance).toBeGreaterThan(0);
    expect(pop[3].crowdingDistance).toBeLessThan(Infinity);
  });

  it('assigns Infinity for single-element front', () => {
    const pop: Population = [makeIndividual([2, 3])];
    const frontIndices = [0];

    assignCrowdingDistance(pop, frontIndices, 2);

    expect(pop[0].crowdingDistance).toBe(Infinity);
  });
});

describe('tournamentSelect', () => {
  it('lower-rank individual wins statistically over 1000 trials', () => {
    const pop: Population = [
      makeIndividual([1, 1], { rank: 0, crowdingDistance: 1.0 }),
      makeIndividual([2, 2], { rank: 1, crowdingDistance: 1.0 }),
    ];

    let seed = 42;
    const rng = (): number => {
      // Mulberry32 PRNG for determinism
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    let rank0Wins = 0;
    const TRIALS = 1000;
    for (let i = 0; i < TRIALS; i++) {
      const winner = tournamentSelect(pop, rng);
      if (winner.rank === 0) rank0Wins++;
    }

    // Rank 0 should win most of the time (at least 60% — both selected indices
    // map to only 2 elements, so each has 50% chance of being picked; rank 0
    // always wins when both are picked differently)
    expect(rank0Wins).toBeGreaterThan(TRIALS * 0.5);
  });

  it('same-rank individual with higher crowding distance wins', () => {
    const pop: Population = [
      makeIndividual([1, 1], { rank: 0, crowdingDistance: 5.0 }),
      makeIndividual([2, 2], { rank: 0, crowdingDistance: 1.0 }),
    ];

    // Deterministic RNG that always picks index 0 then index 1
    let call = 0;
    const rng = (): number => {
      call++;
      return call % 2 === 1 ? 0.1 : 0.9;
    };

    const winner = tournamentSelect(pop, rng);
    // Same rank → higher crowding distance (5.0) wins
    expect(winner.crowdingDistance).toBe(5.0);
  });

  perfIt('completes 100-individual sort in <10ms', () => {
    const pop: Population = [];
    for (let i = 0; i < 100; i++) {
      pop.push(
        makeIndividual(
          [Math.sin(i) * 10, Math.cos(i) * 10],
          { feasible: i % 5 !== 0, totalViolation: i % 5 === 0 ? i * 0.01 : 0 }
        )
      );
    }

    const start = performance.now();
    const fronts = nonDominatedSort(pop, ['minimize', 'minimize']);
    for (const front of fronts) {
      assignCrowdingDistance(pop, front, 2);
    }
    const elapsed = performance.now() - start;

    expect(elapsed).toBeLessThan(10);
    expect(fronts.length).toBeGreaterThan(0);
    // Verify all individuals got ranked
    for (const ind of pop) {
      expect(ind.rank).toBeGreaterThanOrEqual(0);
      expect(ind.crowdingDistance).toBeGreaterThan(0);
    }
  });

  // The 100-individual case without the timing (EBATT-BUGFIX-655): perfIt skips the
  // whole case under PERF_ASSERTIONS=off. rank defaults to 0 in makeIndividual, so
  // "every individual is ranked" is proven by the fronts partitioning 0..99 exactly.
  it('ranks every individual of a 100-individual population into exactly one front', () => {
    const POP_SIZE = 100;
    const pop: Population = [];
    for (let i = 0; i < POP_SIZE; i++) {
      pop.push(
        makeIndividual(
          [Math.sin(i) * 10, Math.cos(i) * 10],
          { feasible: i % 5 !== 0, totalViolation: i % 5 === 0 ? i * 0.01 : 0 }
        )
      );
    }

    const fronts = nonDominatedSort(pop, ['minimize', 'minimize']);
    for (const front of fronts) {
      assignCrowdingDistance(pop, front, 2);
    }

    expect(fronts.length).toBeGreaterThan(0);
    const ranked = fronts.flat().sort((a, b) => a - b);
    expect(ranked).toEqual(Array.from({ length: POP_SIZE }, (_, i) => i));
    fronts.forEach((front, frontIndex) => {
      for (const idx of front) {
        expect(pop[idx].rank).toBe(frontIndex);
      }
    });
    for (const ind of pop) {
      expect(ind.crowdingDistance).toBeGreaterThan(0);
    }
  });
});
