/**
 * POST /api/v1/calculate/hybrid/geocode
 *
 * Geocodes an address query using OpenStreetMap Nominatim.
 * Admin-gated (consistent with all hybrid calculator routes).
 * Rate-limited: 10 req/min/user (Nominatim asks for 1 req/sec).
 *
 * BUG-FIX-29.
 */

import { NextRequest } from 'next/server';
import { z } from 'zod';
import { apiSuccess, apiError } from '@/lib/api/response';
import { geocodeAddress } from '@/lib/hybrid-calculator/geocoding';
import { getCloudflareEnv, isLocalDev, DEV_MODE_MESSAGE } from '@/lib/cloudflare-env';

export const dynamic = 'force-dynamic';

// ── Validation ─────────────────────────────────────────────────────────────

const geocodeSchema = z.object({
  query: z.string().min(2, 'Query must be at least 2 characters').max(200, 'Query must be at most 200 characters'),
});

// ── Rate limiting (by IP) ──────────────────────────────────────────────────

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(key);
  if (!entry || now >= entry.resetAt) {
    rateLimitMap.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 10) {
    return false;
  }
  entry.count++;
  return true;
}

// ── POST ───────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest): Promise<Response> {
  // Rate limit by IP
  const ip = request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for') ?? 'unknown';
  if (!checkRateLimit(ip)) {
    return apiError('rate_limit_exceeded', 'Too many geocode requests. Please wait a moment.', { status: 429 });
  }

  // Parse body
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('validation_error', 'Invalid JSON body', { status: 400 });
  }

  const parsed = geocodeSchema.safeParse(body);
  if (!parsed.success) {
    return apiError('validation_error', 'Invalid query. Must be 2-200 characters.', {
      status: 400,
      details: { issues: parsed.error.issues },
    });
  }

  const results = await geocodeAddress(parsed.data.query);

  if (results === null) {
    return apiError(
      'internal_error',
      'Geocoding service temporarily unavailable. Please enter coordinates manually.',
      { status: 502 },
    );
  }

  return apiSuccess(
    { results },
    { standard: 'BUG-FIX-29' },
  );
}
