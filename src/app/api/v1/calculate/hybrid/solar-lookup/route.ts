/**
 * POST /api/v1/calculate/hybrid/solar-lookup
 *
 * Fetches monthly clearness index + ambient temperature from NASA POWER API
 * for given coordinates. Results are cached in KV for 30 days at ~1 km
 * resolution.
 *
 * Admin-gated (consistent with all hybrid calculator routes).
 * EBATT-105 Sprint 1.
 */

import { NextRequest } from 'next/server';
import { z } from 'zod';
import { apiSuccess, apiError } from '@/lib/api/response';
import {
  fetchNASAPowerData,
  isSolarLookupError,
  buildCacheKey,
  SOLAR_CACHE_TTL_S,
} from '@/lib/hybrid-calculator/solar-lookup';
import type { SolarLookupResult, SolarLookupErrorReason } from '@/lib/hybrid-calculator/solar-lookup';
import { getCloudflareEnv, isLocalDev, DEV_MODE_MESSAGE } from '@/lib/cloudflare-env';
import type { KVNamespace } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

// ── Validation ─────────────────────────────────────────────────────────────

const solarLookupSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

// ── Env ────────────────────────────────────────────────────────────────────

interface Env {
  AI_CACHE?: KVNamespace;
}

// ── POST ───────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest): Promise<Response> {
  const env = getCloudflareEnv<Env>();

  // Parse body
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('validation_error', 'Invalid JSON body', { status: 400 });
  }

  const parsed = solarLookupSchema.safeParse(body);
  if (!parsed.success) {
    return apiError('validation_error', 'Invalid coordinates. Latitude must be -90 to 90, longitude -180 to 180.', {
      status: 400,
      details: { issues: parsed.error.issues },
    });
  }

  const { latitude, longitude } = parsed.data;
  const cacheKey = buildCacheKey(latitude, longitude);
  const kv = env?.AI_CACHE;

  // Check KV cache
  if (kv) {
    try {
      const cached = await kv.get(cacheKey, 'json') as SolarLookupResult | null;
      if (cached) {
        return apiSuccess(
          { ...cached, cached: true },
          { standard: 'EBATT-105' },
        );
      }
    } catch {
      // KV read failed — proceed to NASA fetch
    }
  }

  // Fetch from NASA POWER
  const result = await fetchNASAPowerData(latitude, longitude);

  if (isSolarLookupError(result)) {
    const messages: Record<SolarLookupErrorReason, string> = {
      timeout: 'NASA POWER API timed out. The service may be temporarily slow. Please try again or enter monthly values manually.',
      api_error: 'NASA POWER API returned an error. The service may be temporarily unavailable. Please try again later or enter monthly values manually.',
      ocean_location: 'These coordinates appear to be over ocean or an area with no solar data. Please check the latitude and longitude values.',
      data_quality: 'Solar data for these coordinates contains values outside the expected range. Please enter monthly values manually.',
      parse_error: 'Could not parse the response from NASA POWER API. Please try again or enter monthly values manually.',
    };
    return apiError(
      'internal_error',
      messages[result.reason],
      { status: 502, details: { reason: result.reason } },
    );
  }

  // Write to KV cache (best-effort)
  if (kv) {
    try {
      await kv.put(cacheKey, JSON.stringify(result), {
        expirationTtl: SOLAR_CACHE_TTL_S,
      });
    } catch {
      // KV write failed — result is still valid
    }
  }

  return apiSuccess(
    { ...result, cached: false },
    { standard: 'EBATT-105' },
  );
}
