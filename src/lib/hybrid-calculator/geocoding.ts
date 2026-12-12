/**
 * Nominatim geocoding client for address-to-coordinate lookup.
 *
 * Server-side only — Nominatim TOS requires identifying User-Agent and
 * recommends server-side usage. Rate limited to 1 req/sec by their policy;
 * our API route enforces 10 req/min/user.
 *
 * BUG-FIX-29.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export interface GeocodeResult {
  lat: number;
  lng: number;
  displayName: string;
}

/** Nominatim JSON response item (subset we use). */
interface NominatimResult {
  lat: string;
  lon: string;
  display_name: string;
}

// ── Constants ──────────────────────────────────────────────────────────────

const NOMINATIM_BASE_URL = 'https://nominatim.openstreetmap.org/search';

const FETCH_TIMEOUT_MS = 5_000;

const USER_AGENT = 'ebatt.ai/1.0 (contact: contact@ebatt.ai)';

const MAX_RESULTS = 5;

// ── Geocode ────────────────────────────────────────────────────────────────

/**
 * Geocode an address query using OpenStreetMap Nominatim.
 * Returns up to 5 results, or null on any failure.
 */
export async function geocodeAddress(
  query: string,
): Promise<GeocodeResult[] | null> {
  const url = `${NOMINATIM_BASE_URL}?q=${encodeURIComponent(query)}&format=json&limit=${MAX_RESULTS}&addressdetails=0`;

  let res: Response;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT },
    });
    clearTimeout(timer);
  } catch {
    return null;
  }

  if (!res.ok) {
    return null;
  }

  let body: NominatimResult[];
  try {
    body = (await res.json()) as NominatimResult[];
  } catch {
    return null;
  }

  if (!Array.isArray(body) || body.length === 0) {
    return [];
  }

  return body
    .filter((r) => r.lat && r.lon && r.display_name)
    .map((r) => ({
      lat: parseFloat(r.lat),
      lng: parseFloat(r.lon),
      displayName: r.display_name,
    }))
    .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));
}
