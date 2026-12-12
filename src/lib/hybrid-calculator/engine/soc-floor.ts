import 'server-only';

/**
 * Hybrid SoC floor enforced within the hour (#1940, EBATT-762).
 *
 * The battery simulations tested socMin only at the start of an hour, so one KiBaM step
 * could carry the SoC from just above the floor to well below it. stepBatteryAboveFloor
 * caps each hour's discharge at the charge above the floor, on the (q1 + q2) / qmax basis
 * that socMin and minSocPct use, and reports the capped current as shortfall. Callers book
 * it exactly as they book the KiBaM rate-limited shortfall (EBATT-685 A2).
 */

import { stepBattery } from './sim-helpers';
import type { BatterySimState, BatteryStepOutcome } from './sim-helpers';

const PERCENT = 100;

/**
 * A SoC (%) less than this far above socMin counts as at the floor. KiBaM conserves charge
 * only to float precision, so a capped hour can end a few 1e-12 % either side of socMin.
 */
export const SOC_FLOOR_EPSILON_PCT = 1e-9;

/** True when the battery may not discharge this hour: SoC below socMin, or at it within the epsilon. */
export function atSocFloor(socPct: number, socMinPct: number): boolean {
  return socPct < socMinPct + SOC_FLOOR_EPSILON_PCT;
}

/**
 * One KiBaM step whose discharge is capped so the hour ends at socMin at the lowest.
 * dt is 1 h, so the charge above the floor (Ah) is also the largest allowed current (A).
 * A charging or zero current passes through to stepBattery unchanged.
 *
 * @returns stepBattery's outcome for the allowed current, with the capped part of the
 *   request added to shortfallCurrent; shortfallCurrent never exceeds the request
 */
export function stepBatteryAboveFloor(
  state: BatterySimState,
  current: number,
  socMinPct: number,
): BatteryStepOutcome {
  if (!(current > 0)) return stepBattery(state, current);
  const aboveFloorAh = state.q1 + state.q2 - (socMinPct / PERCENT) * state.qmax;
  const allowed = Math.min(current, Math.max(aboveFloorAh, 0));
  const outcome = stepBattery(state, allowed);
  return {
    wastedCurrent: outcome.wastedCurrent,
    shortfallCurrent: outcome.shortfallCurrent + (current - allowed),
  };
}
