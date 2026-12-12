// SPDX-License-Identifier: AGPL-3.0-or-later AND BSD-3-Clause
// Portions derived from CENTAUR, Copyright (c) 2017 Julius Susanto,
// BSD 3-Clause (LICENSES/BSD-3-Clause-CENTAUR.txt).
import 'server-only';

/**
 * PV-Battery-Generator Mode 4: Genset Grid Former, Battery Ramp Control
 *
 * Between the start/stop time setpoints, the battery operates on ramp control:
 *   - PV array has a firm power output setpoint. If PV output drops below the
 *     setpoint, the battery discharges to cover the difference.
 *   - If the load is below the PV output setpoint, normal PV-generator operation
 *     takes place with excess solar power charging the battery.
 * Outside the time window, the system operates as a normal PV-generator system
 * with excess solar power charging the battery.
 *
 * Python source: chron_sim.py lines 395-533.
 * Python bug fix: P_pv_out (lines 449, 455) used before definition in ramp branch.
 * Fixed by pre-computing pvAcOutput at the start of each hour.
 */

import { updateBatteryState } from './sim-helpers';
import { atSocFloor, stepBatteryAboveFloor } from './soc-floor';
import type { BatterySimState, HourlyArrays } from './sim-helpers';
import type { PVCoupling } from './types';
import type { PVBattGenParams } from './sim-pv-batt-gen';

const HOURS_PER_YEAR = 8760;

/**
 * Mode 4: Genset grid former with battery ramp control.
 */
export function simulateGenGridFormer(params: PVBattGenParams): HourlyArrays {
  const {
    P_ld, P_pv, pvCoupling, vDc, effConv, socMin,
    battState, Pg_tot, Pg_min, pSet, tSet,
  } = params;

  const P_gen: number[] = new Array(HOURS_PER_YEAR);
  const P_uns: number[] = new Array(HOURS_PER_YEAR);
  const P_pv_exc: number[] = new Array(HOURS_PER_YEAR);
  const P_gen_exc: number[] = new Array(HOURS_PER_YEAR);
  const q: number[] = new Array(HOURS_PER_YEAR + 1);
  q[0] = battState.soc;

  for (let i = 0; i < HOURS_PER_YEAR; i++) {
    const h = (i + 1) % 24;

    // Pre-compute AC-side PV output (Python bug fix: P_pv_out undefined in ramp branch)
    const pvAcOutput = pvCoupling === 'DC' ? P_pv[i] * effConv : P_pv[i];

    if (h >= tSet[0] && h < tSet[1] && P_ld[i] > pSet) {
      simulateRampHour(
        i, P_ld[i], P_pv[i], pvAcOutput, pvCoupling, vDc, effConv,
        socMin, battState, Pg_tot, Pg_min, pSet,
        P_gen, P_uns, P_pv_exc, P_gen_exc, q,
      );
    } else {
      simulateNormalPVGenHour(
        i, P_ld[i], pvAcOutput, pvCoupling, vDc, effConv,
        battState, Pg_tot, Pg_min,
        P_gen, P_uns, P_pv_exc, P_gen_exc, q,
      );
    }
  }

  return { P_ld, P_gen, P_uns, P_pv_exc, P_gen_exc, q };
}

// ── Ramp Hour ──────────────────────────────────────────────────────────────

function simulateRampHour(
  i: number,
  load: number,
  pvRaw: number,
  pvAcOutput: number,
  pvCoupling: PVCoupling,
  vDc: number,
  effConv: number,
  socMin: number,
  battState: BatterySimState,
  Pg_tot: number,
  Pg_min: number,
  pSet: number,
  P_gen: number[],
  P_uns: number[],
  P_pv_exc: number[],
  P_gen_exc: number[],
  q: number[],
): void {
  // Battery current for ramp setpoint
  let i_b: number;
  if (pvCoupling === 'DC') {
    const i_s = pvRaw / vDc;
    i_b = pSet / (vDc * effConv) - i_s;
  } else {
    const i_net = (pSet - pvRaw) / vDc;
    i_b = i_net < 0 ? i_net * effConv : i_net / effConv;
  }

  // At the SoC floor: the generator covers the setpoint deficit
  let p_def = 0;
  if (atSocFloor(battState.soc, socMin) && i_b > 0) {
    p_def = i_b * vDc * effConv;
    i_b = 0;
  }

  // One KiBaM step first, capped at the SoC floor (#1940): the shortfall must be known before generator loading
  const { wastedCurrent, shortfallCurrent } = stepBatteryAboveFloor(battState, i_b, socMin);
  const shortfallW = shortfallCurrent * vDc * effConv;

  // Generator loading
  let pUns = 0;
  if (pSet - p_def + Pg_min > load) {
    P_gen[i] = Pg_min;
    // EBATT-685 A1: the generator's excess absorbs the shortfall first; only the remainder is unsupplied
    const surplus = Pg_min - load + pSet - p_def;
    const absorbed = Math.min(Math.max(surplus, 0), shortfallW);
    P_gen_exc[i] = surplus - absorbed;
    pUns = shortfallW - absorbed;
  } else {
    P_gen_exc[i] = 0;
    if (Pg_tot + pvAcOutput < load) {
      P_gen[i] = Pg_tot;
      pUns = load - Pg_tot - (pSet - p_def) + shortfallW;
    } else {
      P_gen[i] = load - pvAcOutput;
    }
  }
  P_uns[i] = Math.max(0, pUns);

  P_pv_exc[i] = wastedCurrent > 0 ? wastedCurrent * vDc : 0;
  q[i + 1] = battState.soc;
}

// ── Normal PV-Gen Hour (outside ramp window) ───────────────────────────────

function simulateNormalPVGenHour(
  i: number,
  load: number,
  pvAcOutput: number,
  pvCoupling: PVCoupling,
  vDc: number,
  effConv: number,
  battState: BatterySimState,
  Pg_tot: number,
  Pg_min: number,
  P_gen: number[],
  P_uns: number[],
  P_pv_exc: number[],
  P_gen_exc: number[],
  q: number[],
): void {
  let pvExc = 0;

  if (pvAcOutput + Pg_min > load) {
    P_uns[i] = 0;
    if (pvAcOutput > 0 && Pg_min < load) {
      pvExc = pvAcOutput + Pg_min - load;
      P_gen_exc[i] = 0;
      P_gen[i] = Pg_min;
    } else {
      P_gen_exc[i] = Pg_min - load;
      P_gen[i] = load;
      if (pvAcOutput > 0 && Pg_min > load) {
        pvExc = pvAcOutput;
      }
    }
  } else {
    P_gen_exc[i] = 0;
    if (Pg_tot + pvAcOutput < load) {
      P_gen[i] = Pg_tot;
      P_uns[i] = load - Pg_tot - pvAcOutput;
    } else {
      P_gen[i] = load - pvAcOutput;
      P_uns[i] = 0;
    }
  }

  // Excess PV charges battery
  let i_b: number;
  if (pvCoupling === 'DC') {
    i_b = -pvExc / (vDc * effConv);
  } else {
    i_b = (-pvExc / vDc) * effConv;
  }

  const wastedCurrent = updateBatteryState(battState, i_b);
  P_pv_exc[i] = wastedCurrent > 0 ? wastedCurrent * vDc : 0;
  q[i + 1] = battState.soc;
}
