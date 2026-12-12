/**
 * NSGA-II Core Algorithms — Non-dominated Sorting, Crowding Distance, Tournament Selection
 *
 * EBATT-106 Sprint 2: Implements Deb's constraint-domination principle for
 * multi-objective optimization with constraint handling.
 */

import type { Individual, Population, ObjectiveDirection } from './types';

// ── Pareto Dominance ─────────────────────────────────────────────────────

/**
 * Standard Pareto dominance comparison between two objective vectors.
 * Returns 1 if a dominates b, -1 if b dominates a, 0 if neither.
 */
function paretoDominates(
  a: number[],
  b: number[],
  directions: ObjectiveDirection[]
): -1 | 0 | 1 {
  let aBetter = false;
  let bBetter = false;

  for (let i = 0; i < a.length; i++) {
    const mult = directions[i] === 'minimize' ? 1 : -1;
    const va = a[i] * mult;
    const vb = b[i] * mult;
    if (va < vb) aBetter = true;
    else if (vb < va) bBetter = true;
    if (aBetter && bBetter) return 0;
  }

  if (aBetter && !bBetter) return 1;
  if (bBetter && !aBetter) return -1;
  return 0;
}

// ── Constraint-Domination ────────────────────────────────────────────────

/**
 * Deb's constraint-domination principle:
 * 1. Feasible dominates infeasible regardless of objectives
 * 2. Among feasible: standard Pareto dominance
 * 3. Among infeasible: lower total violation wins
 *
 * Returns 1 if a dominates b, -1 if b dominates a, 0 if neither.
 */
function constraintDominates(
  a: Individual,
  b: Individual,
  directions: ObjectiveDirection[]
): -1 | 0 | 1 {
  // Rule 1: feasible dominates infeasible
  if (a.feasible && !b.feasible) return 1;
  if (!a.feasible && b.feasible) return -1;

  // Rule 3: among infeasible, lower violation wins
  if (!a.feasible && !b.feasible) {
    if (a.totalViolation < b.totalViolation) return 1;
    if (b.totalViolation < a.totalViolation) return -1;
    return 0;
  }

  // Rule 2: standard Pareto dominance among feasible solutions
  return paretoDominates(a.objectives, b.objectives, directions);
}

// ── Non-dominated Sorting ────────────────────────────────────────────────

/**
 * Non-dominated sorting using Deb's fast approach with constraint-domination.
 * Assigns rank to each individual and returns fronts as arrays of indices.
 */
export function nonDominatedSort(
  pop: Population,
  directions: ObjectiveDirection[]
): number[][] {
  const n = pop.length;
  const dominationCount = new Int32Array(n);
  const dominatedSet: number[][] = Array.from({ length: n }, () => []);
  const fronts: number[][] = [];

  // Pairwise dominance comparison
  for (let p = 0; p < n; p++) {
    for (let q = p + 1; q < n; q++) {
      const cmp = constraintDominates(pop[p], pop[q], directions);
      if (cmp === 1) {
        dominatedSet[p].push(q);
        dominationCount[q]++;
      } else if (cmp === -1) {
        dominatedSet[q].push(p);
        dominationCount[p]++;
      }
    }
  }

  // Collect first front (domination count = 0)
  let currentFront: number[] = [];
  for (let i = 0; i < n; i++) {
    if (dominationCount[i] === 0) {
      currentFront.push(i);
    }
  }

  while (currentFront.length > 0) {
    fronts.push(currentFront);
    const nextFront: number[] = [];
    for (const p of currentFront) {
      pop[p].rank = fronts.length - 1;
      for (const q of dominatedSet[p]) {
        dominationCount[q]--;
        if (dominationCount[q] === 0) {
          nextFront.push(q);
        }
      }
    }
    currentFront = nextFront;
  }

  return fronts;
}

// ── Crowding Distance ────────────────────────────────────────────────────

/**
 * Assigns crowding distance to individuals in a front.
 * Boundary solutions receive Infinity. Distance is normalized per objective.
 * Mutates pop[idx].crowdingDistance in place.
 */
export function assignCrowdingDistance(
  pop: Population,
  frontIndices: number[],
  numObjectives: number
): void {
  const n = frontIndices.length;
  if (n <= 2) {
    for (const idx of frontIndices) pop[idx].crowdingDistance = Infinity;
    return;
  }

  for (const idx of frontIndices) pop[idx].crowdingDistance = 0;

  for (let m = 0; m < numObjectives; m++) {
    // Sort front by objective m
    const sorted = [...frontIndices].sort(
      (a, b) => pop[a].objectives[m] - pop[b].objectives[m]
    );

    // Boundary solutions get infinity
    pop[sorted[0]].crowdingDistance = Infinity;
    pop[sorted[n - 1]].crowdingDistance = Infinity;

    const fMin = pop[sorted[0]].objectives[m];
    const fMax = pop[sorted[n - 1]].objectives[m];
    const range = fMax - fMin;

    if (range === 0) continue;

    for (let i = 1; i < n - 1; i++) {
      const dist =
        (pop[sorted[i + 1]].objectives[m] -
          pop[sorted[i - 1]].objectives[m]) /
        range;
      pop[sorted[i]].crowdingDistance += dist;
    }
  }
}

// ── Tournament Selection ─────────────────────────────────────────────────

/**
 * Binary tournament selection using crowded-comparison operator.
 * Lower rank wins; on tie, higher crowding distance wins.
 */
export function tournamentSelect(
  pop: Population,
  rng: () => number
): Individual {
  const i = Math.floor(rng() * pop.length);
  const j = Math.floor(rng() * pop.length);
  const a = pop[i];
  const b = pop[j];

  if (a.rank < b.rank) return a;
  if (b.rank < a.rank) return b;
  return a.crowdingDistance >= b.crowdingDistance ? a : b;
}
