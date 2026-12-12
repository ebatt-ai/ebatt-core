// SPDX-License-Identifier: AGPL-3.0-or-later AND BSD-3-Clause
// Portions derived from CENTAUR, Copyright (c) 2017 Julius Susanto,
// BSD 3-Clause (LICENSES/BSD-3-Clause-CENTAUR.txt).
import 'server-only';

/**
 * PV-Battery-Generator Topology Simulation
 *
 * Four control modes for hybrid systems with solar PV, battery storage,
 * and diesel/gas generator backup.
 *
 * Python source: chron_sim.py lines 267-541.
 *
 * Diverges from the Python source (#1939): an AC-coupled genset (modes 2-3) must cover the
 * AC deficit i_b·vDc·effConv, and overload unmet load is referred to AC once.
 *
 * Modes 1-3: Battery dominant — battery is primary storage, generator
 *   activates when SoC drops below socMin (cycle charging for modes 1-2,
 *   load following for mode 3).
 * Mode 4: Genset grid former — split to sim-mode4.ts (Fallback A: 300-line gate).
 */

import { updateBatteryState } from './sim-helpers';
import { atSocFloor, stepBatteryAboveFloor } from './soc-floor';
import { simulateGenGridFormer } from './sim-mode4';
import type { BatterySimState, HourlyArrays } from './sim-helpers';
import type { ControlMode, PVCoupling } from './types';

const HOURS_PER_YEAR = 8760;

export interface PVBattGenParams {
  P_ld: number[];
  P_pv: number[];
  pvCoupling: PVCoupling;
  vDc: number;
  effConv: number;
  /** Minimum SoC (%) */
  socMin: number;
  /** Cycle-charging target SoC (%) */
  socCyc: number;
  battState: BatterySimState;
  /** Maximum generator capacity (W) */
  Pg_tot: number;
  /** Minimum generator loading (W) */
  Pg_min: number;
  /** Generator charging efficiency (fraction) */
  chgEff: number;
  controlMode: ControlMode;
  /** Power setpoint for Mode 4 (W) */
  pSet: number;
  /** Time window for Mode 4 [start_hour, stop_hour] */
  tSet: [number, number];
}

/**
 * Run PV-Battery-Generator simulation for 8760 hours.
 */
export function simulatePVBattGen(params: PVBattGenParams): HourlyArrays {
  const { controlMode } = params;

  if (controlMode === 5 as ControlMode) {
    throw new Error('Control mode 5 is not implemented');
  }

  if (controlMode >= 1 && controlMode <= 3) {
    return simulateBattDominant(params);
  }
  if (controlMode === 4) {
    return simulateGenGridFormer(params);
  }

  throw new Error(`Unsupported control mode: ${controlMode}`);
}

// ── Modes 1-3: Battery Dominant ────────────────────────────────────────────

function simulateBattDominant(params: PVBattGenParams): HourlyArrays {
  const {
    P_ld, P_pv, pvCoupling, vDc, effConv, socMin, socCyc,
    battState, Pg_tot, Pg_min, chgEff, controlMode,
  } = params;

  const P_gen: number[] = new Array(HOURS_PER_YEAR);
  const P_uns: number[] = new Array(HOURS_PER_YEAR);
  const P_pv_exc: number[] = new Array(HOURS_PER_YEAR);
  const P_gen_exc: number[] = new Array(HOURS_PER_YEAR);
  const q: number[] = new Array(HOURS_PER_YEAR + 1);
  q[0] = battState.soc;

  let cycCharge = false;

  for (let i = 0; i < HOURS_PER_YEAR; i++) {
    let i_b = computeBatteryCurrent(
      P_ld[i], P_pv[i], pvCoupling, vDc, effConv,
    );

    if (atSocFloor(battState.soc, socMin) || cycCharge) {
      // Generator active
      if (i_b > 0) {
        const e_g = computeGenEnergy(i_b, vDc, controlMode, chgEff, effConv);

        if (e_g > Pg_tot) {
          P_uns[i] = unmetAcPower(e_g, Pg_tot, controlMode, chgEff, effConv);
          P_gen[i] = Pg_tot;
          i_b = 0;
        } else if (controlMode === 3) {
          if (e_g < Pg_min) {
            P_gen[i] = Pg_min;
            i_b = -(Pg_min - e_g) * effConv / vDc;
          } else {
            P_gen[i] = e_g;
            i_b = 0;
          }
          P_uns[i] = 0;
        } else {
          P_uns[i] = 0;
          P_gen[i] = Pg_tot;
          i_b = computeExcessChargeCurrent(
            Pg_tot, e_g, vDc, controlMode, chgEff, effConv,
          );
        }
      } else {
        P_uns[i] = 0;
        P_gen[i] = Pg_tot;
        i_b = i_b - (Pg_tot * chgEff) / vDc;
      }

      const wastedCurrent = updateBatteryState(battState, i_b);
      P_gen_exc[i] = wastedCurrent > 0 ? wastedCurrent * vDc : 0;
      P_pv_exc[i] = 0;
      q[i + 1] = battState.soc;

      cycCharge = (controlMode === 1 || controlMode === 2) && battState.soc < socCyc;
    } else {
      P_gen[i] = 0;
      P_gen_exc[i] = 0;

      const { wastedCurrent, shortfallCurrent } = stepBatteryAboveFloor(battState, i_b, socMin);
      P_pv_exc[i] = wastedCurrent > 0 ? wastedCurrent * vDc : 0;
      q[i + 1] = battState.soc;
      // KiBaM rate limit plus the in-hour floor cap, AC-referred (EBATT-685 A2, #1940);
      // the generator starts next hour
      P_uns[i] = shortfallCurrent * vDc * effConv;
    }
  }

  return { P_ld, P_gen, P_uns, P_pv_exc, P_gen_exc, q };
}

// ── Shared Helpers ─────────────────────────────────────────────────────────

function computeBatteryCurrent(
  load: number,
  pvPower: number,
  pvCoupling: PVCoupling,
  vDc: number,
  effConv: number,
): number {
  if (pvCoupling === 'DC') {
    const i_l = load / (vDc * effConv);
    const i_s = pvPower / vDc;
    return i_l - i_s;
  }
  const i_l = (load - pvPower) / vDc;
  return i_l < 0 ? i_l * effConv : i_l / effConv;
}

/**
 * Generator power needed to cover the DC discharge current i_b (W at the genset).
 * Mode 1: DC-coupled genset feeding the bus through its charger. Modes 2-3: AC-coupled
 * genset serving the AC deficit i_b·vDc·effConv directly (#1939; was / effConv).
 */
function computeGenEnergy(
  i_b: number,
  vDc: number,
  controlMode: ControlMode,
  chgEff: number,
  effConv: number,
): number {
  if (controlMode === 1) {
    return (i_b * vDc) / chgEff;
  }
  return i_b * vDc * effConv;
}

/**
 * Unmet AC load when the generator cannot cover e_g, referred to AC once (#1939).
 * Mode 1 measures e_g at the terminals of a DC-coupled genset behind its charger, so the
 * gap reaches the load through the charger and the converter; modes 2-3 measure it at AC.
 */
function unmetAcPower(
  e_g: number,
  Pg_tot: number,
  controlMode: ControlMode,
  chgEff: number,
  effConv: number,
): number {
  const gap = e_g - Pg_tot;
  return controlMode === 1 ? gap * chgEff * effConv : gap;
}

function computeExcessChargeCurrent(
  Pg_tot: number,
  e_g: number,
  vDc: number,
  controlMode: ControlMode,
  chgEff: number,
  effConv: number,
): number {
  if (controlMode === 1) {
    return -((Pg_tot - e_g) * chgEff) / vDc;
  }
  return -((Pg_tot - e_g) * effConv) / vDc;
}
