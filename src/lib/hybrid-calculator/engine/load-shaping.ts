import 'server-only';

/**
 * Load Shaping — daily load window and inverter continuous limit (EBATT-685)
 */

import type { HourlyArrays } from './sim-helpers';
import type { InverterParams, LoadModelParams, LoadWindow } from './types';

/** True when profile hour `hour` ([hour, hour+1)) lies in the window */
export function inLoadWindow(hour: number, window: LoadWindow): boolean {
  return window.startHour < window.endHour
    ? hour >= window.startHour && hour < window.endHour
    : hour >= window.startHour || hour < window.endHour;
}

/** Adds the window's constant load to both seasonal 24 h profiles; sigmas are unchanged */
export function applyLoadWindow(load: LoadModelParams): LoadModelParams {
  const { window } = load;
  if (!window) return load;
  const add = (profile: number[]): number[] =>
    profile.map((kw, hour) => (inLoadWindow(hour, window) ? kw + window.powerKw : kw));
  return { ...load, summerLoad: add(load.summerLoad), winterLoad: add(load.winterLoad) };
}

export interface InverterSplit {
  /** Hourly load the inverter can serve (W) */
  served: number[];
  /** Hourly load above the continuous rating (W) */
  overload: number[];
}

/** Splits the hourly AC load (W) at the inverter's continuous rating */
export function splitAtInverter(P_ld: number[], inverter?: InverterParams): InverterSplit {
  if (!inverter) return { served: P_ld, overload: new Array(P_ld.length).fill(0) };
  const cap = inverter.continuousW;
  return {
    served: P_ld.map((p) => Math.min(p, cap)),
    overload: P_ld.map((p) => Math.max(p - cap, 0)),
  };
}

/** Restores the full demand and adds the inverter overload to unsupplied power */
export function addInverterOverload(
  hourly: HourlyArrays,
  P_ld: number[],
  overload: number[],
): HourlyArrays {
  return { ...hourly, P_ld, P_uns: hourly.P_uns.map((u, i) => u + overload[i]) };
}
