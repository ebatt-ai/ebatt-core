// SPDX-License-Identifier: AGPL-3.0-or-later AND BSD-3-Clause
// Portions derived from CENTAUR, Copyright (c) 2017 Julius Susanto,
// BSD 3-Clause (LICENSES/BSD-3-Clause-CENTAUR.txt).
import 'server-only';

/**
 * Stochastic Load Model
 *
 * Generates an 8760-element hourly load profile for one year with
 * distinct summer and winter load patterns and Gaussian noise.
 *
 * Based on the seasonal load model described in CENTAUR documentation.
 * Southern hemisphere: months 0-3, 10-11 = summer; 4-9 = winter.
 * Northern hemisphere: seasons are swapped.
 */

import type { LoadModelParams } from './types';
import { gaussianArray } from './prng';

/** Days in each month (non-leap year, total = 365) */
const DAYS_PER_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Hours in a year: sum of DAYS_PER_MONTH × 24 */
const HOURS_PER_YEAR = 8760;

/** Hours per day */
const HOURS_PER_DAY = 24;

/**
 * Returns true if the given month (0-indexed) is a summer month
 * in the Southern hemisphere.
 *
 * Southern summer: Jan-Apr (0-3) and Nov-Dec (10-11).
 */
function isSouthernSummer(month: number): boolean {
  return month < 4 || month > 9;
}

/**
 * Creates an 8760-element hourly load profile (kW) for one year.
 *
 * Each hour: avgLoad[hourOfDay] + sigma × gaussianRandom(rng)
 *
 * @param params - Load model parameters (profiles, sigmas, hemisphere)
 * @param rng - Seedable uniform [0,1) random number generator
 * @returns Array of 8760 hourly load values (kW)
 */
export function createLoads(
  params: LoadModelParams,
  rng: () => number,
): number[] {
  const { summerLoad, winterLoad, summerSigma, winterSigma, hemisphere } =
    params;

  // For northern hemisphere, swap summer and winter profiles
  // (Python: if hemi == 'North': swap l_sum and l_win)
  const summer = hemisphere === 'north' ? winterLoad : summerLoad;
  const winter = hemisphere === 'north' ? summerLoad : winterLoad;
  const sigmaS = hemisphere === 'north' ? winterSigma : summerSigma;
  const sigmaW = hemisphere === 'north' ? summerSigma : winterSigma;

  const loads: number[] = new Array(HOURS_PER_YEAR);
  let idx = 0;

  for (let month = 0; month < 12; month++) {
    const days = DAYS_PER_MONTH[month];
    const isSummer = isSouthernSummer(month);
    const profile = isSummer ? summer : winter;
    const sigma = isSummer ? sigmaS : sigmaW;

    for (let day = 0; day < days; day++) {
      // Generate 24 Gaussian noise values for this day
      const noise = gaussianArray(rng, HOURS_PER_DAY);
      for (let hour = 0; hour < HOURS_PER_DAY; hour++) {
        loads[idx] = profile[hour] + sigma * noise[hour];
        idx++;
      }
    }
  }

  return loads;
}
