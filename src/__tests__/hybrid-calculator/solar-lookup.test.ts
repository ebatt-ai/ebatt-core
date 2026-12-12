/**
 * Solar lookup — NASA POWER API client + route tests.
 * EBATT-105 Sprint 1.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchNASAPowerData,
  isSolarLookupError,
  buildCacheKey,
  SOLAR_CACHE_TTL_S,
  classifyAndFillMonths,
} from '@/lib/hybrid-calculator/solar-lookup';

// ── buildCacheKey ──────────────────────────────────────────────────────────

describe('buildCacheKey', () => {
  it('rounds to 2 decimal places', () => {
    const key = buildCacheKey(-1.2867, 36.8172);
    expect(key).toBe('solar:-1.29:36.82');
  });

  it('produces same key for nearby coordinates', () => {
    const a = buildCacheKey(-1.2851, 36.8199);
    const b = buildCacheKey(-1.2860, 36.8152);
    expect(a).toBe(b);
  });

  it('produces different key for distant coordinates', () => {
    const a = buildCacheKey(-1.29, 36.82);
    const b = buildCacheKey(51.51, -0.13);
    expect(a).not.toBe(b);
  });

  it('handles negative coordinates', () => {
    const key = buildCacheKey(-33.87, -151.21);
    expect(key).toBe('solar:-33.87:-151.21');
  });
});

// ── fetchNASAPowerData ─────────────────────────────────────────────────────

describe('fetchNASAPowerData', () => {
  const validResponse = {
    properties: {
      parameter: {
        ALLSKY_KT: {
          '1': 0.55, '2': 0.58, '3': 0.52, '4': 0.48,
          '5': 0.50, '6': 0.47, '7': 0.45, '8': 0.46,
          '9': 0.51, '10': 0.53, '11': 0.54, '12': 0.56,
        },
        T2M: {
          '1': 25.3, '2': 25.8, '3': 25.1, '4': 24.2,
          '5': 22.5, '6': 20.8, '7': 20.1, '8': 20.5,
          '9': 22.0, '10': 23.4, '11': 24.5, '12': 25.0,
        },
      },
    },
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('returns 12 clearness values between 0 and 1', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(validResponse),
    }));

    const result = await fetchNASAPowerData(-1.29, 36.82);
    expect(isSolarLookupError(result)).toBe(false);
    if (!isSolarLookupError(result)) {
      expect(result.monthlyClearness).toHaveLength(12);
      for (const kt of result.monthlyClearness) {
        expect(kt).toBeGreaterThan(0);
        expect(kt).toBeLessThanOrEqual(1);
      }
    }
  });

  it('returns 12 temperature values', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(validResponse),
    }));

    const result = await fetchNASAPowerData(-1.29, 36.82);
    expect(isSolarLookupError(result)).toBe(false);
    if (!isSolarLookupError(result)) {
      expect(result.monthlyTemps).toHaveLength(12);
      for (const t of result.monthlyTemps) {
        expect(Number.isFinite(t)).toBe(true);
      }
    }
  });

  it('returns api_error for non-ok responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
    }));

    const result = await fetchNASAPowerData(-1.29, 36.82);
    expect(isSolarLookupError(result)).toBe(true);
    if (isSolarLookupError(result)) {
      expect(result.reason).toBe('api_error');
    }
  });

  it('returns ocean_location when data contains -999', async () => {
    const oceanResponse = {
      properties: {
        parameter: {
          ALLSKY_KT: {
            '1': -999, '2': -999, '3': -999, '4': -999,
            '5': -999, '6': -999, '7': -999, '8': -999,
            '9': -999, '10': -999, '11': -999, '12': -999,
          },
          T2M: {
            '1': -999, '2': -999, '3': -999, '4': -999,
            '5': -999, '6': -999, '7': -999, '8': -999,
            '9': -999, '10': -999, '11': -999, '12': -999,
          },
        },
      },
    };

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(oceanResponse),
    }));

    const result = await fetchNASAPowerData(0, 0);
    expect(isSolarLookupError(result)).toBe(true);
    if (isSolarLookupError(result)) {
      expect(result.reason).toBe('ocean_location');
    }
  });

  it('succeeds with partial NASA data (2 missing kt months) and reports filledMonths', async () => {
    const partialResponse = {
      properties: {
        parameter: {
          ALLSKY_KT: {
            '1': 0.55, '2': 0.58, '3': 0.52, '4': 0.48,
            '5': -999, '6': 0.47, '7': 0.45, '8': 0.46,
            '9': -999, '10': 0.53, '11': 0.54, '12': 0.56,
          },
          T2M: {
            '1': 25.3, '2': 25.8, '3': 25.1, '4': 24.2,
            '5': -999, '6': 20.8, '7': 20.1, '8': 20.5,
            '9': -999, '10': 23.4, '11': 24.5, '12': 25.0,
          },
        },
      },
    };

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(partialResponse),
    }));

    const result = await fetchNASAPowerData(39.74, -104.99);
    expect(isSolarLookupError(result)).toBe(false);
    if (!isSolarLookupError(result)) {
      expect(result.filledMonths).toBe(2);
      expect(result.monthlyClearness).toHaveLength(12);
      expect(result.monthlyTemps).toHaveLength(12);
      // All interpolated values must be finite and in (0, 1]
      for (const kt of result.monthlyClearness) {
        expect(Number.isFinite(kt)).toBe(true);
        expect(kt).toBeGreaterThan(0);
        expect(kt).toBeLessThanOrEqual(1);
      }
    }
  });

  it('returns timeout on network error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Network error')));

    const result = await fetchNASAPowerData(-1.29, 36.82);
    expect(isSolarLookupError(result)).toBe(true);
    if (isSolarLookupError(result)) {
      expect(result.reason).toBe('timeout');
    }
  });

  it('returns parse_error when response is missing parameter data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ properties: {} }),
    }));

    const result = await fetchNASAPowerData(-1.29, 36.82);
    expect(isSolarLookupError(result)).toBe(true);
    if (isSolarLookupError(result)) {
      expect(result.reason).toBe('parse_error');
    }
  });

  it('accepts Kt=1.0 (arid locations)', async () => {
    const aridResponse = {
      properties: {
        parameter: {
          ALLSKY_KT: {
            '1': 0.95, '2': 0.97, '3': 1.0, '4': 0.98,
            '5': 0.96, '6': 0.94, '7': 0.93, '8': 0.95,
            '9': 0.97, '10': 0.98, '11': 0.96, '12': 0.95,
          },
          T2M: {
            '1': 30.0, '2': 32.0, '3': 35.0, '4': 38.0,
            '5': 40.0, '6': 42.0, '7': 43.0, '8': 42.0,
            '9': 39.0, '10': 36.0, '11': 33.0, '12': 31.0,
          },
        },
      },
    };

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(aridResponse),
    }));

    const result = await fetchNASAPowerData(23.42, 25.66);
    expect(isSolarLookupError(result)).toBe(false);
    if (!isSolarLookupError(result)) {
      expect(result.monthlyClearness[2]).toBe(1.0);
    }
  });

  it('returns data_quality for Kt > 1', async () => {
    const badResponse = {
      properties: {
        parameter: {
          ALLSKY_KT: {
            '1': 1.5, '2': 0.5, '3': 0.5, '4': 0.5,
            '5': 0.5, '6': 0.5, '7': 0.5, '8': 0.5,
            '9': 0.5, '10': 0.5, '11': 0.5, '12': 0.5,
          },
          T2M: {
            '1': 25.0, '2': 25.0, '3': 25.0, '4': 25.0,
            '5': 25.0, '6': 25.0, '7': 25.0, '8': 25.0,
            '9': 25.0, '10': 25.0, '11': 25.0, '12': 25.0,
          },
        },
      },
    };

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(badResponse),
    }));

    const result = await fetchNASAPowerData(-1.29, 36.82);
    expect(isSolarLookupError(result)).toBe(true);
    if (isSolarLookupError(result)) {
      expect(result.reason).toBe('data_quality');
    }
  });

  it('rounds clearness to 3 decimal places and temps to 1', async () => {
    const preciseResponse = {
      properties: {
        parameter: {
          ALLSKY_KT: {
            '1': 0.55123, '2': 0.58456, '3': 0.52789, '4': 0.48012,
            '5': 0.50345, '6': 0.47678, '7': 0.45901, '8': 0.46234,
            '9': 0.51567, '10': 0.53890, '11': 0.54123, '12': 0.56456,
          },
          T2M: {
            '1': 25.345, '2': 25.867, '3': 25.123, '4': 24.256,
            '5': 22.512, '6': 20.878, '7': 20.134, '8': 20.567,
            '9': 22.089, '10': 23.445, '11': 24.512, '12': 25.089,
          },
        },
      },
    };

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(preciseResponse),
    }));

    const result = await fetchNASAPowerData(-1.29, 36.82);
    expect(isSolarLookupError(result)).toBe(false);
    if (!isSolarLookupError(result)) {
      expect(result.monthlyClearness[0]).toBe(0.551);
      expect(result.monthlyTemps[0]).toBe(25.3);
    }
  });
});

// ── classifyAndFillMonths ──────────────────────────────────────────────────

describe('classifyAndFillMonths', () => {
  const validKt = [
    0.55, 0.58, 0.52, 0.48, 0.50, 0.47,
    0.45, 0.46, 0.51, 0.53, 0.54, 0.56,
  ];
  const validT = [
    25.3, 25.8, 25.1, 24.2, 22.5, 20.8,
    20.1, 20.5, 22.0, 23.4, 24.5, 25.0,
  ];

  it('returns normal result without filledMonths key when all 12 valid', () => {
    const result = classifyAndFillMonths([...validKt], [...validT]);
    expect(isSolarLookupError(result)).toBe(false);
    if (!isSolarLookupError(result)) {
      expect(result.monthlyClearness).toHaveLength(12);
      expect(result.monthlyTemps).toHaveLength(12);
      expect(result.filledMonths).toBeUndefined();
      expect(result.monthlyClearness[0]).toBe(0.55);
      expect(result.monthlyTemps[0]).toBe(25.3);
    }
  });

  it('interpolates 2 missing kt months from bracket neighbours', () => {
    const kt = [...validKt];
    const t = [...validT];
    kt[4] = -999; t[4] = -999;
    kt[8] = -999; t[8] = -999;
    const result = classifyAndFillMonths(kt, t);
    expect(isSolarLookupError(result)).toBe(false);
    if (!isSolarLookupError(result)) {
      expect(result.filledMonths).toBe(2);
      // idx 4 neighbours: idx 3 (0.48), idx 5 (0.47) → avg 0.475
      expect(result.monthlyClearness[4]).toBe(0.475);
      // idx 8 neighbours: idx 7 (0.46), idx 9 (0.53) → avg 0.495
      expect(result.monthlyClearness[8]).toBe(0.495);
      // t idx 4: (24.2 + 20.8) / 2 = 22.5
      expect(result.monthlyTemps[4]).toBe(22.5);
      // t idx 8: (20.5 + 23.4) / 2 = 21.95 → rounded to 22.0
      expect(result.monthlyTemps[8]).toBe(22.0);
    }
  });

  it('wraps circularly when missing kt is at index 0', () => {
    const kt = [...validKt];
    const t = [...validT];
    kt[0] = -999;
    t[0] = -999;
    const result = classifyAndFillMonths(kt, t);
    expect(isSolarLookupError(result)).toBe(false);
    if (!isSolarLookupError(result)) {
      expect(result.filledMonths).toBe(1);
      // idx 0 wrap: left = idx 11 (0.56), right = idx 1 (0.58) → avg 0.57
      expect(result.monthlyClearness[0]).toBe(0.57);
      // t idx 0: (25.0 + 25.8) / 2 = 25.4
      expect(result.monthlyTemps[0]).toBe(25.4);
    }
  });

  it('wraps circularly when missing kt is at index 11', () => {
    const kt = [...validKt];
    const t = [...validT];
    kt[11] = -999;
    t[11] = -999;
    const result = classifyAndFillMonths(kt, t);
    expect(isSolarLookupError(result)).toBe(false);
    if (!isSolarLookupError(result)) {
      expect(result.filledMonths).toBe(1);
      // idx 11 wrap: left = idx 10 (0.54), right = idx 0 (0.55) → avg 0.545
      expect(result.monthlyClearness[11]).toBe(0.545);
    }
  });

  it('returns ocean_location error when all 12 months missing', () => {
    const kt = new Array(12).fill(-999);
    const t = new Array(12).fill(-999);
    const result = classifyAndFillMonths(kt, t);
    expect(isSolarLookupError(result)).toBe(true);
    if (isSolarLookupError(result)) {
      expect(result.reason).toBe('ocean_location');
    }
  });

  it('interpolates 5 missing kt months', () => {
    const kt = [...validKt];
    const t = [...validT];
    [2, 4, 6, 8, 10].forEach((i) => {
      kt[i] = -999;
      t[i] = -999;
    });
    const result = classifyAndFillMonths(kt, t);
    expect(isSolarLookupError(result)).toBe(false);
    if (!isSolarLookupError(result)) {
      expect(result.filledMonths).toBe(5);
      expect(result.monthlyClearness).toHaveLength(12);
      expect(result.monthlyTemps).toHaveLength(12);
      // All output kt values should be finite and in (0, 1]
      for (const kt of result.monthlyClearness) {
        expect(Number.isFinite(kt)).toBe(true);
        expect(kt).toBeGreaterThan(0);
        expect(kt).toBeLessThanOrEqual(1);
      }
    }
  });

  it('skips bad-range kt (kt > 1) as an invalid interpolation source', () => {
    // One month has kt = -999 (missing), adjacent month has kt = 1.2 (bad range)
    // Classifier must return data_quality error because bad values are present
    // alongside missing — preserves existing data-quality guard behaviour.
    const kt = [...validKt];
    const t = [...validT];
    kt[4] = -999;
    t[4] = -999;
    kt[5] = 1.2; // out of range
    const result = classifyAndFillMonths(kt, t);
    expect(isSolarLookupError(result)).toBe(true);
    if (isSolarLookupError(result)) {
      expect(result.reason).toBe('data_quality');
    }
  });
});

// ── Constants ──────────────────────────────────────────────────────────────

describe('SOLAR_CACHE_TTL_S', () => {
  it('is 30 days in seconds', () => {
    expect(SOLAR_CACHE_TTL_S).toBe(30 * 24 * 60 * 60);
  });
});
