import 'server-only';

/**
 * Simulation Helper Functions
 *
 * PV output generation, battery state initialization, and summary statistics
 * for the chronological simulation engine.
 */

import { aguiarHourlyG0 } from './synth-solar';
import { incidentHDKR } from './hdkr';
import { estimateConstants, capacityStep, modeledCapacity } from './kinetic-battery';
import type { SolarParams, BatteryParams, BatteryConstants, GeneratorParams } from './types';

const HOURS_PER_YEAR = 8760;
const DAYS_PER_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// ── Types ──────────────────────────────────────────────────────────────────

export interface PVGenerationResult {
  /** 8760 hourly horizontal irradiance (W/m²) */
  G0: number[];
  /** 8760 hourly tilted surface irradiance (W/m²) */
  GT: number[];
  /** 8760 hourly PV array output (W) */
  P_pv: number[];
}

export interface BatterySimState {
  k: number;
  c: number;
  qmax: number;
  q1: number;
  q2: number;
  /** Current SoC as percentage (0-100) */
  soc: number;
}

export interface HourlyArrays {
  /** Hourly load demand (W) */
  P_ld: number[];
  /** Hourly generator output (W) */
  P_gen: number[];
  /** Hourly unsupplied power (W) */
  P_uns: number[];
  /** Hourly excess PV (W) */
  P_pv_exc: number[];
  /** Hourly excess generator (W) */
  P_gen_exc: number[];
  /** Battery SoC array (%, length 8761 — initial + 8760 hourly) */
  q: number[];
}

// ── PV Output Generation ───────────────────────────────────────────────────

/**
 * Generate 8760-hour PV array output from solar parameters and site latitude.
 *
 * Pipeline: Aguiar synthetic G0 → HDKR tilted surface → temperature derating → AC clip.
 */
export function generatePVOutput(
  pv: SolarParams,
  latitude: number,
  rng: () => number,
): PVGenerationResult {
  // Synthetic horizontal irradiance
  const { G0, kt } = aguiarHourlyG0(pv.monthlyKtm, latitude, rng);

  // Tilted surface irradiance via HDKR
  const GT = incidentHDKR({
    G0,
    kt,
    latitude,
    tilt: pv.tilt,
    azimuth: pv.azimuth,
    albedo: pv.albedo,
  });

  // Temperature derating: k_t[h] = 1 - gamma * T_amb[month]
  const k_t: number[] = new Array(HOURS_PER_YEAR);
  let idx = 0;
  for (let m = 0; m < 12; m++) {
    const hoursInMonth = DAYS_PER_MONTH[m] * 24;
    const derating = 1 - pv.gamma * pv.ambientTemp[m];
    for (let h = 0; h < hoursInMonth; h++) {
      k_t[idx] = derating;
      idx++;
    }
  }

  // PV array output: GT * k_t * (pStc * kE * kM / 1000) * effPv
  const pvFactor = (pv.pStc * pv.kE * pv.kM) / 1000;
  const P_pv: number[] = new Array(HOURS_PER_YEAR);
  for (let i = 0; i < HOURS_PER_YEAR; i++) {
    let power = GT[i] * k_t[i] * pvFactor * pv.effPv;
    // AC coupling: clip to inverter rating
    if (pv.pvCoupling === 'AC' && power > pv.pInv) {
      power = pv.pInv;
    }
    P_pv[i] = power;
  }

  return { G0, GT, P_pv };
}

// ── Battery State Initialization ───────────────────────────────────────────

/** Error threshold for failed battery constant estimation */
const ESTIMATION_ERROR_THRESHOLD = 999;
/** Largest relative RMS fit residual accepted as a KiBaM curve (EBATT-685 A12) */
const MAX_FIT_RELATIVE_RMS = 0.05;

/** A schema-accepted battery whose KiBaM fit is unusable: the route maps it to 400 (EBATT-685 A10, #1950). */
export class BatteryFitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BatteryFitError';
  }
}

/**
 * Initialize battery simulation state by estimating KiBaM constants, with the
 * fitted qmax rescaled to the battery's rated capacity (see ratedCapacityScale).
 *
 * @throws BatteryFitError if estimation fails (error >= 999) or the fit is not KiBaM (A12); Error or BatteryFitError if a rating is given
 *   and ratedCapacityScale rejects it or the fit
 */
export function initBatteryState(battery: BatteryParams): BatterySimState {
  const result = estimateConstants({
    initialGuess: [0.6, 0.4, 650],
    currents: battery.currents.map((c) => c * battery.nBatt),
    times: battery.times,
    errorTolerance: 1,
    maxIterations: 20,
  });

  if (result.error >= ESTIMATION_ERROR_THRESHOLD) {
    throw new BatteryFitError(
      `Battery constant estimation failed: error=${result.error.toFixed(2)}, ` +
        `converged=${result.converged}`,
    );
  }

  const [k, c, fittedQmax] = result.constants;
  // EBATT-685 A12: reject a fit that is not a KiBaM curve (400, not 500)
  const n = battery.currents.length;
  const meanAh = battery.currents.reduce((sum, v, j) => sum + v * battery.nBatt * battery.times[j], 0) / n;
  const relativeRms = result.error / Math.sqrt(n) / meanAh;
  if (!(k > 0) || !(c > 0 && c < 1) || !(fittedQmax > 0) || relativeRms > MAX_FIT_RELATIVE_RMS) {
    throw new BatteryFitError(`Battery constant estimation failed: k=${k}, c=${c}, qmax=${fittedQmax}, relative RMS=${(relativeRms * 100).toFixed(2)}%`);
  }
  const qmax = fittedQmax * ratedCapacityScale(battery, { k, c, qmax: fittedQmax });
  const q1 = qmax * c;
  const q2 = qmax * (1 - c);

  return { k, c, qmax, q1, q2, soc: battery.soc0 * 100 };
}

const WH_PER_KWH = 1000;

/**
 * Factor that scales the fitted bank capacity so each parallel string delivers its
 * rated Ah at the curve's longest discharge time (EBATT-685 A5).
 *
 * KiBaM is linear in qmax: scaling qmax by s scales the capacity delivered at any
 * discharge time by s and leaves k and c unchanged. The fit receives currents
 * multiplied by nBatt (see initBatteryState), so the model capacity is a bank value
 * and is divided by nBatt before comparing with the per-string rating.
 *
 * @returns 1 when the battery has neither ratedAh nor ratedKwh (behaviour before EBATT-685)
 * @throws Error when the rating is not positive, or when the fitted model delivers no
 *   positive capacity at the longest time (a fit that did not converge)
 */
export function ratedCapacityScale(battery: BatteryParams, fitted: BatteryConstants): number {
  const ratedAh =
    battery.ratedAh ??
    (battery.ratedKwh !== undefined ? (battery.ratedKwh * WH_PER_KWH) / battery.vDc : undefined);
  if (ratedAh === undefined) return 1;
  if (!(ratedAh > 0)) {
    throw new Error('Battery rated capacity must be positive');
  }

  let longest = 0;
  for (let j = 1; j < battery.times.length; j++) {
    if (battery.times[j] > battery.times[longest]) longest = j;
  }
  const perStringAh = modeledCapacity(fitted, battery.times[longest]) / battery.nBatt;
  if (!(perStringAh > 0)) {
    throw new BatteryFitError(
      'Battery rated capacity needs a positive fitted capacity at the longest discharge time',
    );
  }
  return ratedAh / perStringAh;
}

// ── Summary Statistics ─────────────────────────────────────────────────────

/**
 * Compute energy summary from hourly simulation arrays.
 *
 * All hourly values are in W; dividing by 1000 yields kWh (1-hour timestep).
 */
export function computeSummary(
  hourly: HourlyArrays,
  pvOutput?: PVGenerationResult,
  generator?: GeneratorParams,
): {
  totalEnergyDemand: number;
  energyUnsupplied: number;
  unsuppliedPercent: number;
  pvSummary?: { totalGHI: number; totalIncident: number; totalPV: number; usefulPV: number; excessPV: number };
  generatorSummary?: { loadSupplied: number; excessGen: number; fuelUsed: number };
} {
  const sumW = (arr: number[]): number => arr.reduce((s, v) => s + v, 0);

  const totalDemandW = sumW(hourly.P_ld);
  const totalUnsW = sumW(hourly.P_uns);
  const totalEnergyDemand = totalDemandW / 1000;
  const energyUnsupplied = totalUnsW / 1000;
  const unsuppliedPercent =
    totalDemandW > 0 ? (totalUnsW / totalDemandW) * 100 : 0;

  let pvSummary: { totalGHI: number; totalIncident: number; totalPV: number; usefulPV: number; excessPV: number } | undefined;
  if (pvOutput) {
    const totalPV = sumW(pvOutput.P_pv) / 1000;
    const excessPV = sumW(hourly.P_pv_exc) / 1000;
    pvSummary = {
      totalGHI: sumW(pvOutput.G0) / 1000,
      totalIncident: sumW(pvOutput.GT) / 1000,
      totalPV,
      usefulPV: totalPV - excessPV,
      excessPV,
    };
  }

  let generatorSummary: { loadSupplied: number; excessGen: number; fuelUsed: number } | undefined;
  if (generator) {
    const totalGenW = sumW(hourly.P_gen);
    const totalExcW = sumW(hourly.P_gen_exc);
    generatorSummary = {
      loadSupplied: totalGenW / 1000,
      excessGen: totalExcW / 1000,
      fuelUsed: (totalGenW / 1000) * generator.eFuel,
    };
  }

  return { totalEnergyDemand, energyUnsupplied, unsuppliedPercent, pvSummary, generatorSummary };
}

// ── Battery Step Helper ────────────────────────────────────────────────────

/**
 * Perform a single KiBaM battery step and update mutable state.
 *
 * @returns Wasted current (A) if max charging reached, else 0
 */
export function updateBatteryState(
  state: BatterySimState,
  current: number,
): number {
  const result = capacityStep({
    q1: state.q1,
    q2: state.q2,
    k: state.k,
    c: state.c,
    qmax: state.qmax,
    current,
    dt: 1,
  });

  state.q1 = result.q1;
  state.q2 = result.q2;
  state.soc = ((result.q1 + result.q2) / state.qmax) * 100;

  return result.wastedCurrent;
}

/** Discharge shortfall at or below this (A) is float noise in the charge balance */
const SHORTFALL_EPSILON_A = 1e-6;

export interface BatteryStepOutcome {
  /** Charge current refused at full charge (A) — as updateBatteryState returns */
  wastedCurrent: number;
  /** Discharge current requested but not delivered because KiBaM's available well limits it (A) */
  shortfallCurrent: number;
}

/**
 * One KiBaM step that also reports the rate-limited discharge shortfall.
 * KiBaM conserves charge (q1' + q2' = q1 + q2 − i·dt, dt = 1 h), so the current
 * actually drawn is the drop in total charge.
 */
export function stepBattery(state: BatterySimState, current: number): BatteryStepOutcome {
  const before = state.q1 + state.q2;
  const wastedCurrent = updateBatteryState(state, current);
  const delivered = before - (state.q1 + state.q2);
  // A refusal cannot deliver negative energy: cap at the requested current (EBATT-685 A7)
  const gap = current > 0 ? Math.min(current, current - delivered) : 0;
  return { wastedCurrent, shortfallCurrent: gap > SHORTFALL_EPSILON_A ? gap : 0 };
}
