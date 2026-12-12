/**
 * NASA POWER API client for solar data lookup.
 *
 * Fetches monthly clearness index (ALLSKY_KT) and ambient temperature (T2M)
 * for a given lat/lng. Used by the hybrid calculator to auto-fill PV input fields.
 *
 * EBATT-105 Sprint 1.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export interface SolarLookupResult {
  monthlyClearness: number[];
  monthlyTemps: number[];
  /**
   * Number of months that were filled via interpolation because NASA POWER
   * returned `-999` (no satellite/reanalysis value) at those months.
   * Omitted when no interpolation was needed. EBATT-209.
   */
  filledMonths?: number;
}

export type SolarLookupErrorReason =
  | 'timeout'
  | 'api_error'
  | 'ocean_location'
  | 'data_quality'
  | 'parse_error';

export interface SolarLookupError {
  error: true;
  reason: SolarLookupErrorReason;
}

export function isSolarLookupError(
  result: SolarLookupResult | SolarLookupError,
): result is SolarLookupError {
  return 'error' in result && result.error === true;
}

/** NASA POWER API response shape (subset we use). */
interface NASAPowerResponse {
  properties: {
    parameter: {
      ALLSKY_KT: Record<string, number>;
      T2M: Record<string, number>;
    };
  };
}

// ── Constants ──────────────────────────────────────────────────────────────

const NASA_POWER_BASE_URL =
  'https://power.larc.nasa.gov/api/temporal/climatology/point';

const MONTH_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];

const FETCH_TIMEOUT_MS = 15_000;

/** Cache TTL: 30 days in seconds. */
export const SOLAR_CACHE_TTL_S = 30 * 24 * 60 * 60;

// ── Cache key builder ──────────────────────────────────────────────────────

/**
 * Build a deterministic KV cache key for a coordinate pair.
 * Rounds to 2 decimal places (~1.1 km resolution) so nearby lookups
 * share a single cache entry.
 */
export function buildCacheKey(lat: number, lng: number): string {
  const rlat = Math.round(lat * 100) / 100;
  const rlng = Math.round(lng * 100) / 100;
  return `solar:${rlat}:${rlng}`;
}

// ── Classifier + interpolation (EBATT-209) ────────────────────────────────

/**
 * Classify a 12-month NASA POWER payload and interpolate missing months.
 *
 * NASA POWER returns `-999` at any month where no satellite/reanalysis value
 * exists (true ocean, small-island cells, partial month-window outages).
 * Only a 12-of-12 `-999` result truly indicates ocean. This helper:
 *
 * 1. Classifies the input by counting `-999` / missing kt months:
 *    - 0 missing  → normal result; `filledMonths` omitted.
 *    - 1-11       → interpolate missing months from nearest valid neighbours
 *                   (circular wrap); `filledMonths` = count.
 *    - 12 missing → `{ error: true, reason: 'ocean_location' }`.
 *
 * 2. Preserves the existing data-quality guards for non-missing indices:
 *    - kt outside `(0, 1]`     → `{ error: true, reason: 'data_quality' }`.
 *    - t not `Number.isFinite` → `{ error: true, reason: 'data_quality' }`.
 *
 * Interpolation rule: for each missing index `i`, scan outward (`d = 1..11`)
 * circularly. If both left and right valid neighbours exist, use the mean;
 * otherwise use whichever exists. (Unreachable fallback of 0 if neither
 * exists — only possible when all 12 are missing, which short-circuits above.)
 *
 * Exported for unit testing; used by `fetchNASAPowerData`.
 */
export function classifyAndFillMonths(
  ktValues: number[],
  t2mValues: number[],
): SolarLookupResult | SolarLookupError {
  if (ktValues.length !== 12 || t2mValues.length !== 12) {
    return { error: true, reason: 'parse_error' };
  }

  // Identify missing kt months (-999 or undefined).
  const missingMask = ktValues.map(
    (kt) => kt === undefined || kt === -999,
  );
  const missingCount = missingMask.filter(Boolean).length;

  // All 12 missing → ocean.
  if (missingCount === 12) {
    return { error: true, reason: 'ocean_location' };
  }

  // Data-quality guard for non-missing indices (preserves pre-EBATT-209
  // behaviour — out-of-range kt or non-finite t still triggers data_quality).
  for (let i = 0; i < 12; i++) {
    if (missingMask[i]) continue;
    const kt = ktValues[i];
    const t = t2mValues[i];
    if (kt <= 0 || kt > 1) {
      return { error: true, reason: 'data_quality' };
    }
    if (!Number.isFinite(t)) {
      return { error: true, reason: 'data_quality' };
    }
  }

  // Interpolate missing months using nearest valid neighbours (circular).
  const filledKt: number[] = ktValues.slice();
  const filledT: number[] = t2mValues.slice();

  for (let i = 0; i < 12; i++) {
    if (!missingMask[i]) continue;

    let leftKt: number | undefined;
    let rightKt: number | undefined;
    let leftT: number | undefined;
    let rightT: number | undefined;

    for (let d = 1; d <= 11; d++) {
      if (leftKt === undefined) {
        const lIdx = ((i - d) % 12 + 12) % 12;
        if (!missingMask[lIdx]) {
          leftKt = ktValues[lIdx];
          leftT = t2mValues[lIdx];
        }
      }
      if (rightKt === undefined) {
        const rIdx = (i + d) % 12;
        if (!missingMask[rIdx]) {
          rightKt = ktValues[rIdx];
          rightT = t2mValues[rIdx];
        }
      }
      if (leftKt !== undefined && rightKt !== undefined) break;
    }

    if (leftKt !== undefined && rightKt !== undefined) {
      filledKt[i] = (leftKt + rightKt) / 2;
      filledT[i] = ((leftT ?? 0) + (rightT ?? 0)) / 2;
    } else if (leftKt !== undefined) {
      filledKt[i] = leftKt;
      filledT[i] = leftT ?? 0;
    } else if (rightKt !== undefined) {
      filledKt[i] = rightKt;
      filledT[i] = rightT ?? 0;
    } else {
      // Unreachable once missingCount < 12.
      filledKt[i] = 0;
      filledT[i] = 0;
    }
  }

  const result: SolarLookupResult = {
    monthlyClearness: filledKt.map((kt) => Math.round(kt * 1000) / 1000),
    monthlyTemps: filledT.map((t) => Math.round(t * 10) / 10),
  };
  if (missingCount > 0) {
    result.filledMonths = missingCount;
  }
  return result;
}

// ── NASA POWER fetch ───────────────────────────────────────────────────────

/**
 * Fetch monthly clearness index and ambient temperature from NASA POWER API.
 * Returns a SolarLookupError with a specific reason on failure, allowing the
 * route and client to show targeted error messages.
 */
export async function fetchNASAPowerData(
  lat: number,
  lng: number,
): Promise<SolarLookupResult | SolarLookupError> {
  const url = `${NASA_POWER_BASE_URL}?parameters=ALLSKY_KT,T2M&community=RE&longitude=${lng}&latitude=${lat}&format=JSON`;

  let res: Response;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
  } catch {
    return { error: true, reason: 'timeout' };
  }

  if (!res.ok) {
    return { error: true, reason: 'api_error' };
  }

  let body: NASAPowerResponse;
  try {
    body = (await res.json()) as NASAPowerResponse;
  } catch {
    return { error: true, reason: 'parse_error' };
  }

  // Extract monthly values
  const ktRaw = body?.properties?.parameter?.ALLSKY_KT;
  const t2mRaw = body?.properties?.parameter?.T2M;

  if (!ktRaw || !t2mRaw) {
    return { error: true, reason: 'parse_error' };
  }

  // Collect raw monthly values in calendar order. Missing months (-999) and
  // out-of-range values are handled by classifyAndFillMonths below. This
  // replaces the EBATT-105 early-exit that misclassified inland cells with
  // partial NASA gaps (e.g. Denver, Auckland) as ocean_location (EBATT-209).
  const ktValues: number[] = [];
  const t2mValues: number[] = [];

  for (const key of MONTH_KEYS) {
    const kt = ktRaw[key];
    const t = t2mRaw[key];
    ktValues.push(kt);
    t2mValues.push(t);
  }

  return classifyAndFillMonths(ktValues, t2mValues);
}
