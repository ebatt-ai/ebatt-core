/**
 * Seedable PRNG and Gaussian random number generation.
 *
 * Mulberry32: 32-bit PRNG with full-period 2^32.
 * Box-Muller transform: converts uniform → standard normal N(0,1).
 *
 * Replaces np.random.randn() and np.random.rand() from the Python engine.
 */

/**
 * Mulberry32 PRNG — returns a function that produces uniform random
 * numbers in [0, 1) from a 32-bit integer seed.
 *
 * Reference: https://gist.github.com/tommyettinger/46a874533244883189143505d203312c
 */
export function mulberry32(seed: number): () => number {
  let state = seed | 0;
  return (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Box-Muller transform — produces a single standard normal N(0,1) value
 * from a uniform [0,1) RNG.
 *
 * z = sqrt(-2 ln(u1)) * cos(2π u2)
 */
export function gaussianRandom(rng: () => number): number {
  const u1 = rng();
  const u2 = rng();
  // Guard against u1 === 0 which would produce -Infinity from ln(0)
  const safeU1 = u1 === 0 ? Number.EPSILON : u1;
  return Math.sqrt(-2 * Math.log(safeU1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Generate an array of n standard normal N(0,1) random values.
 */
export function gaussianArray(rng: () => number, n: number): number[] {
  const result: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    result[i] = gaussianRandom(rng);
  }
  return result;
}
