/**
 * Evaluation Cache — EBATT-106 Sprint 1
 *
 * Hash-based cache to avoid redundant simulation calls.
 * Discretizes continuous decision variables to 2 decimal places
 * to catch near-duplicates from crossover/mutation.
 */

import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';
import type { CostResult } from '@/lib/hybrid-calculator/cost-model/types';

/** Maximum cache entries before eviction (prevents unbounded memory growth) */
const MAX_CACHE_SIZE = 10_000;

export interface CacheEntry {
  summary: SimulationSummary;
  costResult?: CostResult;
}

/**
 * Evaluation cache to avoid redundant simulation calls.
 *
 * Hashes discretized decision variables + RNG seed into a string key.
 * Integer and categorical variables hash exactly; continuous variables
 * are rounded to 2 decimal places to catch near-duplicates from
 * crossover/mutation.
 */
export class EvalCache {
  private cache = new Map<string, CacheEntry>();
  private _hits = 0;

  get hits(): number {
    return this._hits;
  }

  get size(): number {
    return this.cache.size;
  }

  /** Generate cache key from genes + seed */
  key(genes: (number | string)[], seed: number): string {
    const parts = genes.map((g) =>
      typeof g === 'number' ? Math.round(g * 100).toString(36) : String(g),
    );
    return parts.join('|') + '@' + seed;
  }

  get(genes: (number | string)[], seed: number): CacheEntry | undefined {
    const k = this.key(genes, seed);
    const entry = this.cache.get(k);
    if (entry) this._hits++;
    return entry;
  }

  set(genes: (number | string)[], seed: number, entry: CacheEntry): void {
    if (this.cache.size >= MAX_CACHE_SIZE) {
      this.cache.clear();
    }
    this.cache.set(this.key(genes, seed), entry);
  }
}
