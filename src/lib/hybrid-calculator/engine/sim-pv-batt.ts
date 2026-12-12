// SPDX-License-Identifier: AGPL-3.0-or-later AND BSD-3-Clause
// Portions derived from CENTAUR, Copyright (c) 2017 Julius Susanto,
// BSD 3-Clause (LICENSES/BSD-3-Clause-CENTAUR.txt).
import 'server-only';

/**
 * PV-Battery Topology Simulation
 *
 * Hourly simulation of a solar PV system with battery storage (no generator).
 * Battery is modelled using the KiBaM (Kinetic Battery Model).
 *
 * Python source: chron_sim.py lines 214-262.
 *
 * Diverges from the Python source (#1939): the DC-coupled load crosses the converter
 * once, and the SoC-floor shortfall is referred to AC as in sim-mode4.ts.
 * The SoC floor holds within the hour (#1940): the discharge is capped at socMin (soc-floor.ts).
 */

import { atSocFloor, stepBatteryAboveFloor } from './soc-floor';
import type { BatterySimState, HourlyArrays } from './sim-helpers';
import type { PVCoupling } from './types';

const HOURS_PER_YEAR = 8760;

export interface PVBattParams {
  P_ld: number[];
  P_pv: number[];
  pvCoupling: PVCoupling;
  vDc: number;
  effConv: number;
  /** Minimum SoC (%) — e.g. 20 for 20% */
  socMin: number;
  battState: BatterySimState;
}

/**
 * Run PV-Battery topology simulation for 8760 hours.
 *
 * Battery current convention: positive = discharge, negative = charge.
 */
export function simulatePVBatt(params: PVBattParams): HourlyArrays {
  const { P_ld, P_pv, pvCoupling, vDc, effConv, socMin, battState } = params;

  const P_uns: number[] = new Array(HOURS_PER_YEAR);
  const P_pv_exc: number[] = new Array(HOURS_PER_YEAR);
  const q: number[] = new Array(HOURS_PER_YEAR + 1);

  q[0] = battState.soc;

  for (let i = 0; i < HOURS_PER_YEAR; i++) {
    // Net battery current on the DC bus; the converter efficiency applies once
    let i_b: number;
    if (pvCoupling === 'DC') {
      // DC-coupled PV reaches the battery bus directly; only the load crosses the converter
      const i_l = P_ld[i] / (vDc * effConv);
      const i_s = P_pv[i] / vDc;
      i_b = i_l - i_s;
    } else {
      // AC-coupled: the net AC current crosses the converter once, in its direction
      const i_net = (P_ld[i] - P_pv[i]) / vDc;
      i_b = i_net < 0 ? i_net * effConv : i_net / effConv;
    }

    // At the floor and trying to discharge: record unsupplied
    if (atSocFloor(battState.soc, socMin) && i_b > 0) {
      // Unmet AC load: the DC current referred through the converter once (sim-mode4.ts p_def, #1939)
      P_uns[i] = i_b * vDc * effConv;
      P_pv_exc[i] = 0;
      q[i + 1] = battState.soc;
    } else {
      // Battery can charge or discharge
      const { wastedCurrent, shortfallCurrent } = stepBatteryAboveFloor(battState, i_b, socMin);

      if (wastedCurrent > 0) {
        P_pv_exc[i] = wastedCurrent * vDc;
      } else {
        P_pv_exc[i] = 0;
      }

      q[i + 1] = battState.soc;
      // KiBaM rate limit plus the in-hour floor cap, AC-referred as in sim-mode4.ts (EBATT-685 A2, #1940)
      P_uns[i] = shortfallCurrent * vDc * effConv;
    }
  }

  return {
    P_ld,
    P_gen: new Array(HOURS_PER_YEAR).fill(0),
    P_uns,
    P_pv_exc,
    P_gen_exc: new Array(HOURS_PER_YEAR).fill(0),
    q,
  };
}
