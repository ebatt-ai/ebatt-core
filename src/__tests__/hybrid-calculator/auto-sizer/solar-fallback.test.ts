/**
 * Solar Fallback — Unit Tests (EBATT-644)
 *
 * `getSolarFallback` returns each climate zone written for the northern
 * hemisphere; a site with latitude < 0 gets both arrays shifted six months.
 * Literals below are copied from the module at the pre-change commit
 * (01dc608c5 / b58658916) so the unchanged-output cases are independent of the
 * implementation.
 */

import { describe, it, expect } from 'vitest';
import { getSolarFallback } from '../../../lib/hybrid-calculator/auto-sizer/solar-fallback';

const NORTHERN_TROPICAL_KTM = [0.50, 0.50, 0.50, 0.48, 0.45, 0.43, 0.42, 0.44, 0.47, 0.48, 0.49, 0.50];
const NORTHERN_TROPICAL_TEMP = [27, 27, 27, 27, 26, 25, 25, 25, 26, 27, 27, 27];
const NORTHERN_ARID_KTM = [0.62, 0.63, 0.64, 0.65, 0.66, 0.67, 0.67, 0.66, 0.64, 0.63, 0.62, 0.61];
const NORTHERN_ARID_TEMP = [18, 20, 24, 28, 33, 37, 39, 38, 34, 28, 23, 19];
/** Today's subtropical arrays (southern seasons); also the shifted northern arrays. */
const LEGACY_SUBTROPICAL_KTM = [0.55, 0.54, 0.52, 0.48, 0.44, 0.42, 0.43, 0.46, 0.49, 0.52, 0.54, 0.55];
const LEGACY_SUBTROPICAL_TEMP = [24, 24, 22, 19, 16, 14, 13, 14, 17, 20, 22, 24];
/** The northern-form subtropical arrays added by EBATT-644. */
const NORTHERN_SUBTROPICAL_KTM = [0.43, 0.46, 0.49, 0.52, 0.54, 0.55, 0.55, 0.54, 0.52, 0.48, 0.44, 0.42];
const NORTHERN_SUBTROPICAL_TEMP = [13, 14, 17, 20, 22, 24, 24, 24, 22, 19, 16, 14];
const NORTHERN_TEMPERATE_KTM = [0.38, 0.40, 0.44, 0.47, 0.50, 0.52, 0.53, 0.50, 0.46, 0.42, 0.38, 0.36];
const NORTHERN_TEMPERATE_TEMP = [2, 3, 7, 11, 15, 19, 21, 20, 16, 11, 6, 3];
const NORTHERN_SUBARCTIC_KTM = [0.28, 0.32, 0.38, 0.42, 0.46, 0.48, 0.47, 0.43, 0.38, 0.33, 0.28, 0.25];
const NORTHERN_SUBARCTIC_TEMP = [-15, -12, -6, 1, 7, 13, 16, 14, 8, 1, -6, -12];

const NORTHERN_SUMMER = [5, 6, 7];
const SOUTHERN_SUMMER = [0, 1, 11];

/** Indices of the three highest values, ties broken by lower index, returned sorted. */
function warmestThree(values: number[]): number[] {
  return values
    .map((value, index) => ({ value, index }))
    .sort((a, b) => b.value - a.value || a.index - b.index)
    .slice(0, 3)
    .map((entry) => entry.index)
    .sort((a, b) => a - b);
}

/** Index of the first maximum (month index, 0 = January). */
function clearestMonth(values: number[]): number {
  return values.indexOf(Math.max(...values));
}

/** Index of the first minimum (month index, 0 = January). */
function cloudiestMonth(values: number[]): number {
  return values.indexOf(Math.min(...values));
}

/** The six-month rotation the module must apply for latitude < 0. */
function shift6(values: number[]): number[] {
  return [...values.slice(6), ...values.slice(0, 6)];
}

describe('getSolarFallback — warmest three months (T1)', () => {
  const zones: Array<[string, number]> = [
    ['arid', 20],
    ['subtropical', 30],
    ['temperate', 41],
    ['subarctic', 65],
  ];

  it.each(zones)('should put the warmest three months in Jun–Aug for %s north', (_zone, latitude) => {
    expect(warmestThree(getSolarFallback(latitude).ambientTemp)).toEqual(NORTHERN_SUMMER);
  });

  it.each(zones)('should put the warmest three months in Dec–Feb for %s south', (_zone, latitude) => {
    expect(warmestThree(getSolarFallback(-latitude).ambientTemp)).toEqual(SOUTHERN_SUMMER);
  });
});

describe('getSolarFallback — clearest month (T2)', () => {
  const zones: Array<[string, number]> = [
    ['arid', 20],
    ['subtropical', 30],
    ['temperate', 41],
    ['subarctic', 65],
  ];

  it.each(zones)('should put the clearest month in Jun–Aug for %s north', (_zone, latitude) => {
    expect(NORTHERN_SUMMER).toContain(clearestMonth(getSolarFallback(latitude).monthlyKtm));
  });

  it.each(zones)('should put the clearest month in Dec–Feb for %s south', (_zone, latitude) => {
    expect(SOUTHERN_SUMMER).toContain(clearestMonth(getSolarFallback(-latitude).monthlyKtm));
  });
});

describe('getSolarFallback — northern outputs unchanged (T3)', () => {
  it.each([
    ['tropical', 10, NORTHERN_TROPICAL_KTM, NORTHERN_TROPICAL_TEMP],
    ['arid', 20, NORTHERN_ARID_KTM, NORTHERN_ARID_TEMP],
    ['temperate', 41, NORTHERN_TEMPERATE_KTM, NORTHERN_TEMPERATE_TEMP],
    ['subarctic', 65, NORTHERN_SUBARCTIC_KTM, NORTHERN_SUBARCTIC_TEMP],
  ])('should leave %s north byte-identical', (_zone, latitude, ktm, temp) => {
    expect(getSolarFallback(latitude)).toEqual({ monthlyKtm: ktm, ambientTemp: temp });
  });
});

describe('getSolarFallback — subtropical (T4)', () => {
  it("should return today's arrays for a southern subtropical site", () => {
    expect(getSolarFallback(-30)).toEqual({
      monthlyKtm: LEGACY_SUBTROPICAL_KTM,
      ambientTemp: LEGACY_SUBTROPICAL_TEMP,
    });
  });

  it('should return northern seasons for a northern subtropical site', () => {
    expect(getSolarFallback(30)).toEqual({
      monthlyKtm: NORTHERN_SUBTROPICAL_KTM,
      ambientTemp: NORTHERN_SUBTROPICAL_TEMP,
    });
  });
});

describe('getSolarFallback — tropical decision (T5)', () => {
  it('should shift the tropical zone for a southern site like every other zone', () => {
    const result = getSolarFallback(-10);
    expect(result).toEqual({
      monthlyKtm: [0.42, 0.44, 0.47, 0.48, 0.49, 0.50, 0.50, 0.50, 0.50, 0.48, 0.45, 0.43],
      ambientTemp: [25, 25, 26, 27, 27, 27, 27, 27, 27, 27, 26, 25],
    });
    expect(cloudiestMonth(result.monthlyKtm)).toBe(0);
  });
});

describe('getSolarFallback — equator (T6)', () => {
  it('should treat latitude 0 as northern', () => {
    expect(getSolarFallback(0)).toEqual({
      monthlyKtm: NORTHERN_TROPICAL_KTM,
      ambientTemp: NORTHERN_TROPICAL_TEMP,
    });
  });

  it('should treat negative zero as northern', () => {
    expect(getSolarFallback(-0)).toEqual({
      monthlyKtm: NORTHERN_TROPICAL_KTM,
      ambientTemp: NORTHERN_TROPICAL_TEMP,
    });
  });
});

describe('getSolarFallback — band thresholds unchanged (T7)', () => {
  it.each([
    [-14.99, NORTHERN_TROPICAL_KTM, NORTHERN_TROPICAL_TEMP],
    [-15, NORTHERN_ARID_KTM, NORTHERN_ARID_TEMP],
    [-25, NORTHERN_SUBTROPICAL_KTM, NORTHERN_SUBTROPICAL_TEMP],
    [-40, NORTHERN_TEMPERATE_KTM, NORTHERN_TEMPERATE_TEMP],
    [-60, NORTHERN_SUBARCTIC_KTM, NORTHERN_SUBARCTIC_TEMP],
  ])('should shift the zone selected at %s', (latitude, ktm, temp) => {
    expect(getSolarFallback(latitude)).toEqual({
      monthlyKtm: shift6(ktm),
      ambientTemp: shift6(temp),
    });
  });

  it.each([
    [14.99, NORTHERN_TROPICAL_KTM, NORTHERN_TROPICAL_TEMP],
    [15, NORTHERN_ARID_KTM, NORTHERN_ARID_TEMP],
    [25, NORTHERN_SUBTROPICAL_KTM, NORTHERN_SUBTROPICAL_TEMP],
    [40, NORTHERN_TEMPERATE_KTM, NORTHERN_TEMPERATE_TEMP],
    [60, NORTHERN_SUBARCTIC_KTM, NORTHERN_SUBARCTIC_TEMP],
  ])('should leave the zone selected at %s unshifted', (latitude, ktm, temp) => {
    expect(getSolarFallback(latitude)).toEqual({ monthlyKtm: ktm, ambientTemp: temp });
  });
});

describe('getSolarFallback — fresh arrays (T8)', () => {
  it.each([41, -41])('should not alias the zone table at latitude %s', (latitude) => {
    const original = getSolarFallback(latitude);
    const first = getSolarFallback(latitude);
    first.monthlyKtm[0] += 1;
    first.ambientTemp[0] += 1;

    expect(getSolarFallback(latitude)).toEqual(original);
  });
});

describe('getSolarFallback — Nelson (T9)', () => {
  it('should give Nelson a January summer and January clearness peak', () => {
    const result = getSolarFallback(-41.27);
    expect(result).toEqual({
      monthlyKtm: [0.53, 0.50, 0.46, 0.42, 0.38, 0.36, 0.38, 0.40, 0.44, 0.47, 0.50, 0.52],
      ambientTemp: [21, 20, 16, 11, 6, 3, 2, 3, 7, 11, 15, 19],
    });
    expect(clearestMonth(result.monthlyKtm)).toBe(0);
    expect(warmestThree(result.ambientTemp)).toEqual(SOUTHERN_SUMMER);
  });
});
