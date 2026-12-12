/**
 * Latin Hypercube Sampling — EBATT-106 Sprint 1
 *
 * Generates stratified random samples for mixed-variable search spaces.
 * Continuous: stratified random across [min, max].
 * Integer: stratified random rounded to step size.
 * Categorical: uniform random selection per sample.
 */

import { mulberry32 } from '@/lib/hybrid-calculator/engine/prng';
import type { SearchSpace } from './types';

/**
 * Generate Latin Hypercube Samples for mixed-variable search spaces.
 *
 * @param space Search space definition
 * @param n Number of samples
 * @param seed RNG seed for reproducibility
 * @returns Array of n samples, each a (number|string)[] matching variables order
 */
export function latinHypercubeSample(
  space: SearchSpace,
  n: number,
  seed: number,
): (number | string)[][] {
  const rng = mulberry32(seed);
  const d = space.variables.length;
  const samples: (number | string)[][] = [];

  // For continuous/integer variables: create permutation-based strata
  const permutations: number[][] = [];
  for (let j = 0; j < d; j++) {
    const perm = fisherYatesShuffle(
      Array.from({ length: n }, (_, i) => i),
      rng,
    );
    permutations.push(perm);
  }

  for (let i = 0; i < n; i++) {
    const sample: (number | string)[] = [];
    for (let j = 0; j < d; j++) {
      const v = space.variables[j];
      if (v.type === 'continuous') {
        const stratum = permutations[j][i];
        const u = (stratum + rng()) / n;
        sample.push(v.min + u * (v.max - v.min));
      } else if (v.type === 'integer') {
        const stratum = permutations[j][i];
        const u = (stratum + rng()) / n;
        const raw = v.min + u * (v.max - v.min);
        sample.push(Math.round(raw / v.step) * v.step);
      } else {
        // categorical — uniform random selection
        const idx = Math.floor(rng() * v.values.length);
        sample.push(v.values[idx]);
      }
    }
    samples.push(sample);
  }

  return samples;
}

/** Fisher-Yates shuffle (in-place) using provided RNG */
function fisherYatesShuffle(arr: number[], rng: () => number): number[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
