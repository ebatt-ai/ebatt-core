// SPDX-License-Identifier: GPL-3.0-only
// Based on Julius Susanto's synthetic-solar (GPL-3.0),
// https://github.com/susantoj/synthetic-solar
import 'server-only';

/**
 * Synthetic Solar Radiation Generation
 *
 * Aguiar TAG model for daily and hourly clearness index generation,
 * plus Collares-Pereira & Rabl hourly trend irradiance decomposition.
 *
 * Based on:
 *   - R. Aguiar, M. Collares-Pereira, "A simple procedure for the generation
 *     of sequences of daily radiation values using Markov transition matrices",
 *     Solar Energy, vol. 40, 269-279, 1988
 *   - R. Aguiar, M. Collares-Pereira, "TAG: A time-dependent, autoregressive
 *     Gaussian model for generating synthetic hourly radiation",
 *     Solar Energy, vol. 49, 167-174, 1992
 *   - A. Luque, S. Hegedus, "Handbook of Photovoltaic Science and Engineering",
 *     Wiley, 2003 (Chapter 20)
 */

import { declination, sunriseAngle, eccentricity, digitize } from './solar-geometry';
import { selectMTM } from './markov-matrices';
import type { SolarOutput } from './types';

const DEG_TO_RAD = Math.PI / 180;
const SOLAR_CONSTANT = 1367; // W/m²
const DAYS_PER_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Generate a sequence of synthetic daily clearness indices using Markov chain.
 *
 * @param meanKt Mean monthly clearness index
 * @param initialKt Initial clearness index (seed for chain)
 * @param numDays Number of days to generate
 * @param rng Seedable uniform RNG returning [0, 1)
 * @returns Array of daily Kt values
 */
export function aguiarDailyKt(
  meanKt: number,
  initialKt: number,
  numDays: number,
  rng: () => number
): number[] {
  const { matrix, minState, maxState } = selectMTM(meanKt);
  const stepSize = (maxState - minState) / 10;

  // Build state bin edges
  const states: number[] = new Array(10);
  for (let i = 0; i < 10; i++) {
    states[i] = minState + i * stepSize;
  }

  const result: number[] = new Array(numDays);
  let kti = initialKt;
  result[0] = kti;

  for (let i = 1; i < numDays; i++) {
    // Find current state row (1-based from digitize, subtract 1 for 0-based row)
    const mtmRow = digitize(kti, states);
    const rowIdx = Math.max(0, mtmRow - 1);

    // Cumulative sum of transition probabilities
    const row = matrix[rowIdx];
    const cumSum: number[] = new Array(10);
    cumSum[0] = row[0];
    for (let j = 1; j < 10; j++) {
      cumSum[j] = cumSum[j - 1] + row[j];
    }

    // Random threshold → new state
    const R = rng();
    let newState = digitize(R, cumSum) + 1;
    if (newState > 10) newState = 10;

    // Linear interpolation within state bin
    let kInterp: number;
    if (newState === 1) {
      kInterp = R / cumSum[0];
    } else {
      kInterp = (R - cumSum[newState - 2]) / (cumSum[newState - 1] - cumSum[newState - 2]);
    }

    kti = states[newState - 1] + kInterp * stepSize;
    result[i] = kti;
  }

  return result;
}

/**
 * Generate 24 hourly clearness indices for a single day using the TAG model.
 *
 * @param dailyKt Daily clearness index
 * @param dayOfYear Day of year (1-365)
 * @param latitudeDeg Latitude in degrees
 * @param maxIter Maximum rejection sampling iterations per hour
 * @param rng Seedable uniform RNG
 * @returns Array of 24 hourly clearness indices
 */
export function aguiarHourlyKt(
  dailyKt: number,
  dayOfYear: number,
  latitudeDeg: number,
  maxIter: number,
  rng: () => number
): number[] {
  const delta = declination(dayOfYear);
  const omega = sunriseAngle(delta, latitudeDeg * DEG_TO_RAD);
  const latRad = latitudeDeg * DEG_TO_RAD;

  // Autocorrelation coefficient
  const phi = 0.38 + 0.06 * Math.cos(7.4 * dailyKt - 2.5);

  // TAG model constants
  const lmbda = -0.19 + 1.12 * dailyKt + 0.24 * Math.exp(-8 * dailyKt);
  const eta = 0.32 - 1.6 * (dailyKt - 0.5) ** 2;
  const kappa = 0.19 + 2.27 * dailyKt ** 2 - 2.51 * dailyKt ** 3;
  const A = 0.14 * Math.exp(-20 * (dailyKt - 0.35) ** 2);
  const B = 3 * (dailyKt - 0.45) ** 2 + 16 * dailyKt ** 5;

  const kt: number[] = new Array(24);
  const y: number[] = [];

  for (let h = 1; h <= 24; h++) {
    const angleStart = ((h - 13) * Math.PI) / 12;
    const angleEnd = ((h - 12) * Math.PI) / 12;

    if (angleStart > -omega && angleEnd < omega) {
      // Clear sky clearness index
      const kcs = 0.88 * Math.cos((Math.PI * (h - 12.5)) / 30);

      // Solar elevation angle at centre of hour
      const hAng = ((h - 12.5) * Math.PI) / 12;
      const sinHs =
        Math.cos(hAng) * Math.cos(delta) * Math.cos(latRad) +
        Math.sin(delta) * Math.sin(latRad);
      const hs = Math.asin(Math.max(-1, Math.min(1, sinHs)));

      // Average clearness index and standard deviation
      const ktm = lmbda + eta * Math.exp(-kappa / Math.sin(hs));
      const sigma = A * Math.exp(B * (1 - Math.sin(hs)));

      // Rejection sampling
      let kti = -1;
      let iter = 0;
      let yi = 0;
      while (kti < 0 || kti > kcs) {
        const z = rng();
        const r = (sigma * (z ** 0.135 - (1 - z) ** 0.135)) / 0.1975;
        const yPrev = y.length > 0 ? y[y.length - 1] : 0;
        yi = phi * yPrev + r;
        kti = ktm + sigma * yi;

        iter++;
        if (iter > maxIter) {
          if (kti < 0) kti = 0;
          if (kti > kcs) kti = kcs;
        }
      }

      kt[h - 1] = kti;
      y.push(yi);
    } else {
      kt[h - 1] = 0;
      y.push(0);
    }
  }

  return kt;
}

/**
 * Generate 8760-hour annual trend (clear-sky extraterrestrial) irradiance sequence.
 *
 * Uses Luque & Hegedus (2003) §20.4 for daily extraterrestrial irradiation and
 * §20.5.2 Collares-Pereira & Rabl coefficients for hourly decomposition.
 *
 * @param latitudeDeg Latitude in degrees
 * @returns Array of 8760 hourly irradiance values (W/m²)
 */
export function trendSequence(latitudeDeg: number): number[] {
  const latRad = latitudeDeg * DEG_TO_RAD;
  const G0c: number[] = new Array(8760);

  // Precompute hour angle arrays (1-indexed hours: 1..24)
  const hStart: number[] = new Array(24);
  const hEnd: number[] = new Array(24);
  const hAng: number[] = new Array(24);
  for (let h = 1; h <= 24; h++) {
    hStart[h - 1] = ((h - 13) * Math.PI) / 12;
    hEnd[h - 1] = ((h - 12) * Math.PI) / 12;
    hAng[h - 1] = ((h - 12.5) * Math.PI) / 12;
  }

  for (let d = 1; d <= 365; d++) {
    const eps = eccentricity(d);
    const delta = declination(d);
    const omega = sunriseAngle(delta, latRad);

    // Daily extraterrestrial irradiation (Wh/m²/day) — Luque §20.4
    const B0d =
      (24 / Math.PI) *
      SOLAR_CONSTANT *
      eps *
      (omega * Math.sin(delta) * Math.sin(latRad) -
        Math.cos(delta) * Math.cos(latRad) * Math.sin(-omega));

    // Collares-Pereira & Rabl coefficients
    const omegaS = -omega; // sunrise angle (negative of sunset)
    const a = 0.409 - 0.5016 * Math.sin(omegaS + (60 * Math.PI) / 180);
    const b = 0.6609 + 0.4767 * Math.sin(omegaS + (60 * Math.PI) / 180);

    // Sunrise/sunset hour indices via digitize
    const hSunrise = digitize(omegaS, hStart);
    const hSunset = digitize(-omegaS, hEnd);

    const denominator = omegaS * Math.cos(omegaS) - Math.sin(omegaS);
    const offset = (d - 1) * 24;

    for (let hi = 0; hi < 24; hi++) {
      if (hi < hSunrise || hi >= hSunset) {
        G0c[offset + hi] = 0;
      } else {
        const val =
          (Math.PI / 24) *
          ((Math.cos(hAng[hi]) - Math.cos(omegaS)) / denominator) *
          (a + b * Math.cos(hAng[hi])) *
          B0d;
        G0c[offset + hi] = Math.max(0, val);
      }
    }
  }

  return G0c;
}

/**
 * Generate 8760-hour synthetic solar irradiance from monthly clearness indices.
 *
 * Orchestrates: daily Kt (Markov) → hourly kt (TAG) → trend × kt = G0.
 *
 * @param monthlyKtm 12 monthly mean clearness indices
 * @param latitudeDeg Latitude in degrees
 * @param rng Seedable uniform RNG
 * @returns SolarOutput with G0 and kt arrays (both length 8760)
 */
export function aguiarHourlyG0(
  monthlyKtm: number[],
  latitudeDeg: number,
  rng: () => number
): SolarOutput {
  // Generate daily Kt for each month, chaining from previous month's mean
  const dailyKt: number[] = [];
  let kt0 = monthlyKtm[11]; // seed from December mean
  for (let m = 0; m < 12; m++) {
    const monthly = aguiarDailyKt(monthlyKtm[m], kt0, DAYS_PER_MONTH[m], rng);
    dailyKt.push(...monthly);
    kt0 = monthlyKtm[m];
  }

  // Generate hourly kt for each day
  const hourlyKt: number[] = new Array(8760);
  for (let d = 0; d < 365; d++) {
    const dayKt = aguiarHourlyKt(dailyKt[d], d + 1, latitudeDeg, 10, rng);
    for (let h = 0; h < 24; h++) {
      hourlyKt[d * 24 + h] = dayKt[h];
    }
  }

  // Generate trend and multiply
  const G0c = trendSequence(latitudeDeg);
  const G0: number[] = new Array(8760);
  for (let i = 0; i < 8760; i++) {
    G0[i] = G0c[i] * hourlyKt[i];
  }

  return { G0, kt: hourlyKt };
}
