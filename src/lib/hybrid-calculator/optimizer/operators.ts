/**
 * NSGA-II Genetic Operators — SBX Crossover, Polynomial Mutation, Gene Decoder
 *
 * EBATT-106 Sprint 3: Mixed-variable genetic operators for the hybrid energy
 * system optimizer. Handles continuous, integer, and categorical variables.
 */

import type {
  SearchSpace,
  ContinuousVariable,
  IntegerVariable,
  CategoricalVariable,
  DecisionVariable,
} from './types';

// ── SBX Crossover ───────────────────────────────────────────────────────────

/**
 * Simulated Binary Crossover (SBX) for continuous variables,
 * uniform crossover for integer, random swap for categorical.
 *
 * @returns Two child gene arrays
 */
export function crossover(
  parent1: (number | string)[],
  parent2: (number | string)[],
  space: SearchSpace,
  eta: number,
  rng: () => number,
): [(number | string)[], (number | string)[]] {
  const child1: (number | string)[] = [...parent1];
  const child2: (number | string)[] = [...parent2];

  for (let i = 0; i < space.variables.length; i++) {
    const v = space.variables[i];

    if (v.type === 'continuous') {
      const p1 = parent1[i] as number;
      const p2 = parent2[i] as number;

      if (Math.abs(p1 - p2) < 1e-14) {
        child1[i] = p1;
        child2[i] = p2;
        continue;
      }

      const u = rng();
      const beta = u <= 0.5
        ? Math.pow(2 * u, 1 / (eta + 1))
        : Math.pow(1 / (2 * (1 - u)), 1 / (eta + 1));

      const c1 = 0.5 * ((1 + beta) * p1 + (1 - beta) * p2);
      const c2 = 0.5 * ((1 - beta) * p1 + (1 + beta) * p2);

      child1[i] = clampContinuous(c1, v);
      child2[i] = clampContinuous(c2, v);
    } else if (v.type === 'integer') {
      // Uniform crossover for integer variables
      if (rng() < 0.5) {
        child1[i] = parent2[i];
        child2[i] = parent1[i];
      }
    } else {
      // Categorical: random swap
      if (rng() < 0.5) {
        child1[i] = parent2[i];
        child2[i] = parent1[i];
      }
    }
  }

  return [child1, child2];
}

// ── Polynomial Mutation ─────────────────────────────────────────────────────

/**
 * Polynomial mutation for continuous, integer-step for integer,
 * random-reset for categorical. Mutates genes in place.
 */
export function mutate(
  genes: (number | string)[],
  space: SearchSpace,
  eta: number,
  mutProb: number,
  rng: () => number,
): void {
  for (let i = 0; i < space.variables.length; i++) {
    if (rng() >= mutProb) continue;

    const v = space.variables[i];

    if (v.type === 'continuous') {
      genes[i] = mutateContinuous(genes[i] as number, v, eta, rng);
    } else if (v.type === 'integer') {
      genes[i] = mutateInteger(genes[i] as number, v, rng);
    } else {
      genes[i] = mutateCategorical(v, rng);
    }
  }
}

// ── Gene Decoder ────────────────────────────────────────────────────────────

/**
 * Maps gene array to a named record using variable definitions.
 */
export function decodeGenes(
  genes: (number | string)[],
  space: SearchSpace,
): Record<string, number | string> {
  const decoded: Record<string, number | string> = {};
  for (let i = 0; i < space.variables.length; i++) {
    decoded[space.variables[i].name] = genes[i];
  }
  return decoded;
}

// ── Internal Helpers ────────────────────────────────────────────────────────

function clampContinuous(val: number, v: ContinuousVariable): number {
  return Math.max(v.min, Math.min(v.max, val));
}

function mutateContinuous(
  val: number,
  v: ContinuousVariable,
  eta: number,
  rng: () => number,
): number {
  const u = rng();
  const delta = u < 0.5
    ? Math.pow(2 * u, 1 / (eta + 1)) - 1
    : 1 - Math.pow(2 * (1 - u), 1 / (eta + 1));

  const mutated = val + delta * (v.max - v.min);
  return Math.max(v.min, Math.min(v.max, mutated));
}

function mutateInteger(
  val: number,
  v: IntegerVariable,
  rng: () => number,
): number {
  const direction = rng() < 0.5 ? -1 : 1;
  const steps = rng() < 0.5 ? 1 : 2;
  const mutated = val + direction * steps * v.step;
  const clamped = Math.max(v.min, Math.min(v.max, mutated));
  // Snap to nearest valid step: min + k*step
  return v.min + Math.round((clamped - v.min) / v.step) * v.step;
}

function mutateCategorical(
  v: CategoricalVariable,
  rng: () => number,
): number | string {
  return v.values[Math.floor(rng() * v.values.length)];
}
