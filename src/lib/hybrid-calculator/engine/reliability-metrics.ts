import 'server-only';

/**
 * Reliability Metrics — per-run verification outputs (EBATT-685, 08 §4.2)
 *
 * Loss-of-load hours, per-month unmet and demand energy, and the minimum
 * hour-end SoC, computed from the hourly arrays of any topology.
 */

import type { HourlyArrays } from './sim-helpers';
import type { ReliabilityMetrics } from './types';

/** Days in each month of the synthetic year (non-leap), as in load-model.ts and sim-helpers.ts */
const DAYS_PER_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const HOURS_PER_DAY = 24;
const W_PER_KW = 1000;

/** Unsupplied power at or below this (W) is float noise, not a loss-of-load hour */
export const LOSS_OF_LOAD_THRESHOLD_W = 1e-6;

/** Lowest SoC (%) at an hour end: q[1..]; q[0] is the initial state, not an hour end */
export function minHourEndSoc(q: number[]): number {
  let min = Number.POSITIVE_INFINITY;
  for (let i = 1; i < q.length; i++) {
    if (q[i] < min) min = q[i];
  }
  return min;
}

/** Per-run reliability metrics from one simulation's hourly arrays. */
export function computeReliabilityMetrics(hourly: HourlyArrays): ReliabilityMetrics {
  const monthlyUnmetKwh: number[] = [];
  const monthlyDemandKwh: number[] = [];
  let lossOfLoadHours = 0;
  let idx = 0;

  for (const days of DAYS_PER_MONTH) {
    let unmetW = 0;
    let demandW = 0;
    for (let h = 0; h < days * HOURS_PER_DAY; h++) {
      unmetW += hourly.P_uns[idx];
      demandW += hourly.P_ld[idx];
      if (hourly.P_uns[idx] > LOSS_OF_LOAD_THRESHOLD_W) lossOfLoadHours++;
      idx++;
    }
    monthlyUnmetKwh.push(unmetW / W_PER_KW);
    monthlyDemandKwh.push(demandW / W_PER_KW);
  }

  const metrics: ReliabilityMetrics = { lossOfLoadHours, monthlyUnmetKwh, monthlyDemandKwh };
  if (hourly.q.length > 1) {
    metrics.minSocPct = minHourEndSoc(hourly.q);
  }
  return metrics;
}
