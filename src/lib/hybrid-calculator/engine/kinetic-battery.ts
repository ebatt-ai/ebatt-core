// SPDX-License-Identifier: GPL-3.0-only
// Based on Julius Susanto's kinetic-battery (GPL-3.0),
// https://github.com/susantoj/kinetic-battery
import 'server-only';

/**
 * Kinetic Battery Model (KiBaM) — TypeScript Port
 *
 * Based on Manwell & McGowan (1993).
 * Original Python by Julius Susanto (2014, GPL v3).
 *
 * Two main functions:
 * - capacityStep: single-timestep battery state update
 * - estimateConstants: bounded variable-projection solver for k, c, qmax
 */

import type {
  BatteryConstants,
  BatteryStepParams,
  BatteryStepResult,
  EstimateConstantsParams,
  EstimateConstantsResult,
} from './types';

/**
 * Calculate available and bound charge at the next time step.
 *
 * Based on KiBaM equations from Manwell & McGowan (1993).
 * Convention: i > 0 = discharge, i < 0 = charge.
 */
export function capacityStep(params: BatteryStepParams): BatteryStepResult {
  const { q1: q1_0, q2: q2_0, k, c, qmax, dt } = params;
  let i = params.current;
  let wastedCurrent = 0;

  const r = Math.exp(-k * dt);
  const q0 = q1_0 + q2_0;
  const denom = 1 - r + c * (k * dt - 1 + r);

  // Maximum discharge current (positive)
  const idMax =
    (k * q1_0 * r + q0 * k * c * (1 - r)) / denom;

  // Maximum charge current (negative)
  const icMax =
    (-k * c * qmax + k * q1_0 * r + q0 * k * c * (1 - r)) / denom;

  // Clamp current to physical bounds
  if (i > idMax) {
    i = idMax;
  }
  if (i < icMax) {
    wastedCurrent = icMax - i;
    i = icMax;
  }

  // State update equations
  const q1 =
    q1_0 * r +
    ((q0 * k * c - i) * (1 - r) - i * c * (k * dt - 1 + r)) / k;

  const q2 =
    q2_0 * r +
    q0 * (1 - c) * (1 - r) -
    (i * (1 - c) * (k * dt - 1 + r)) / k;

  // EBATT-685 A7: keep the state physical after every step. A refused discharge is
  // visible in the charge balance (q1 + q2 falls by less than the requested current),
  // so stepBattery books it as unsupplied with no extra term. Over-capacity charge at
  // the top clamp is float noise (icMax already limits charging), so it is dropped.
  let cq1 = Math.max(0, q1);
  let cq2 = Math.max(0, q2);
  const total = cq1 + cq2;
  if (total > qmax) {
    const scale = qmax / total;
    cq1 *= scale;
    cq2 *= scale;
  }

  return { q1: cq1, q2: cq2, wastedCurrent };
}

/**
 * Invert a 3x3 matrix using Cramer's rule (cofactor expansion).
 *
 * Returns null if the matrix is singular (|det| < 1e-12).
 */
export function invert3x3(m: number[][]): number[][] | null {
  const [a, b, c] = [m[0][0], m[0][1], m[0][2]];
  const [d, e, f] = [m[1][0], m[1][1], m[1][2]];
  const [g, h, k] = [m[2][0], m[2][1], m[2][2]];

  const det =
    a * (e * k - f * h) -
    b * (d * k - f * g) +
    c * (d * h - e * g);

  if (Math.abs(det) < 1e-12) {
    return null;
  }

  const invDet = 1 / det;

  return [
    [
      (e * k - f * h) * invDet,
      (c * h - b * k) * invDet,
      (b * f - c * e) * invDet,
    ],
    [
      (f * g - d * k) * invDet,
      (a * k - c * g) * invDet,
      (c * d - a * f) * invDet,
    ],
    [
      (d * h - e * g) * invDet,
      (b * g - a * h) * invDet,
      (a * e - b * d) * invDet,
    ],
  ];
}

/**
 * Capacity (Ah) the KiBaM model delivers at discharge time `T`, from the same
 * expression `estimateConstants` fits (EBATT-685 A5 converts a rated capacity
 * with it). Linear in `qmax`: scaling `qmax` by s scales this by s.
 */
export function modeledCapacity(constants: BatteryConstants, T: number): number {
  const { k, c, qmax } = constants;
  const r = Math.exp(-k * T);
  return (qmax * k * c * T) / (1 - r + c * (k * T - 1 + r));
}

/** Search bounds and grid shape of the A11 projection fit (EBATT-685). */
const LOG_K_MIN = -3;
const LOG_K_MAX = 1.5;
const C_MIN = 0.001;
const C_MAX = 0.999;
const GRID_STEPS = 20;
const ZOOM_CELLS = 2;
const MAX_LEVELS = 16;

interface ProjectedFit {
  k: number;
  c: number;
  qmax: number;
  error: number;
}

/**
 * Least-squares qmax and residual L2 norm at one (k, c) point. For a fixed
 * (k, c) the model is linear in qmax, so qmax = Σ(y·m) / Σ(m²) with
 * m = modeledCapacity({k, c, qmax: 1}, T).
 */
function projectQmax(y: number[], times: number[], log10k: number, c: number): ProjectedFit {
  const k = 10 ** log10k;
  const m = times.map((t) => modeledCapacity({ k, c, qmax: 1 }, t));
  let num = 0;
  let den = 0;
  for (let j = 0; j < y.length; j++) {
    num += y[j] * m[j];
    den += m[j] * m[j];
  }
  const qmax = den > 0 ? num / den : 0;
  let sq = 0;
  for (let j = 0; j < y.length; j++) {
    const d = y[j] - qmax * m[j];
    sq += d * d;
  }
  return { k, c, qmax, error: Math.sqrt(sq) };
}

/**
 * Estimate battery constants k, c, qmax by bounded variable projection
 * (EBATT-685 A11).
 *
 * Model: q = qmax * k * c * T / (1 - exp(-kT) + c * (kT - 1 + exp(-kT)))
 * Minimises |I*T - q(k,c,qmax)|^2. qmax is projected out (see projectQmax) and
 * the (k, c) surface is searched on a 21×21 grid over log10 k ∈ [−3, 1.5] and
 * c ∈ [0.001, 0.999], then zoomed to ±2 cells around the best point, for
 * min(16, maxIterations) levels.
 *
 * `initialGuess` is accepted for signature compatibility but unused: the search
 * is bounded and starts from the grid. It is still returned as the constants on
 * the n < 3 / length-mismatch early return.
 */
export function estimateConstants(
  params: EstimateConstantsParams,
): EstimateConstantsResult {
  const { initialGuess, currents, times, errorTolerance, maxIterations } = params;
  const n = currents.length;

  // Input validation
  if (n !== times.length || n < 3) {
    return { constants: [...initialGuess], converged: false, iterations: 0, error: 9999 };
  }

  // Solution vector: y = I * T
  const y = currents.map((iv, j) => iv * times[j]);
  const levels = Math.min(MAX_LEVELS, maxIterations);

  let loK = LOG_K_MIN;
  let hiK = LOG_K_MAX;
  let loC = C_MIN;
  let hiC = C_MAX;
  let best = projectQmax(y, times, loK, loC);

  for (let level = 0; level < levels; level++) {
    const dk = (hiK - loK) / GRID_STEPS;
    const dc = (hiC - loC) / GRID_STEPS;
    let bestI = 0;
    let bestJ = 0;
    best = projectQmax(y, times, loK, loC);
    for (let i = 0; i <= GRID_STEPS; i++) {
      for (let j = 0; j <= GRID_STEPS; j++) {
        const candidate = projectQmax(y, times, loK + dk * i, loC + dc * j);
        if (candidate.error < best.error) {
          best = candidate;
          bestI = i;
          bestJ = j;
        }
      }
    }
    const bestK = loK + dk * bestI;
    const bestC = loC + dc * bestJ;
    loK = Math.max(LOG_K_MIN, bestK - ZOOM_CELLS * dk);
    hiK = Math.min(LOG_K_MAX, bestK + ZOOM_CELLS * dk);
    loC = Math.max(C_MIN, bestC - ZOOM_CELLS * dc);
    hiC = Math.min(C_MAX, bestC + ZOOM_CELLS * dc);
  }

  return {
    constants: [best.k, best.c, best.qmax],
    converged: best.error < errorTolerance,
    iterations: levels,
    error: best.error,
  };
}
