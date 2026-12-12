/**
 * POST /api/v1/calculate/hybrid/match-products
 *
 * Returns matched battery products and vendors for a Quick Design scenario.
 * Admin-gated (consistent with all hybrid calculator routes).
 * Rate-limited: 20 req/min/user.
 *
 * EBATT-109 Sprint 6.
 */

import { NextRequest } from 'next/server';
import { z } from 'zod';
import { apiSuccess, apiError } from '@/lib/api/response';
import { getCloudflareEnv, isLocalDev, DEV_MODE_MESSAGE } from '@/lib/cloudflare-env';
import { matchBatteryProducts } from '@/lib/hybrid-calculator/auto-sizer/bom-matcher';
import { batteryVisibility } from '@/lib/batteries/visibility';
import { matchManufacturersForQuote } from '@/lib/quotes/matching';
import { resolveTenant } from '@/lib/api/tenant';
import { siteVendorScope } from '@/lib/quotes/site-vendor-scope';
import type { D1Database, KVNamespace } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

// ── Validation ─────────────────────────────────────────────────────────────

const matchProductsSchema = z.object({
  chemistry: z.string().min(1).max(50),
  nominalVoltage: z.number().positive(),
  estimatedCapacityKwh: z.number().positive(),
  requiredUnits: z.number().int().positive(),
  deliveryRegion: z.string().max(50).optional(),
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
  if (entry.count >= 20) {
    return false;
  }
  entry.count++;
  return true;
}

// ── POST ───────────────────────────────────────────────────────────────────

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

export async function POST(request: NextRequest): Promise<Response> {
  const env = getCloudflareEnv<Env>();

  if (!env?.DB) {
    if (isLocalDev()) {
      return apiError('internal_error', DEV_MODE_MESSAGE, { status: 503 });
    }
    return apiError('internal_error', 'Database binding unavailable', { status: 500 });
  }

  // Rate limit
  const ip = request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for') ?? 'unknown';
  if (!checkRateLimit(ip)) {
    return apiError('rate_limit_exceeded', 'Too many requests. Please wait a moment.', { status: 429 });
  }

  // Parse body
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('validation_error', 'Invalid JSON body', { status: 400 });
  }

  const parsed = matchProductsSchema.safeParse(body);
  if (!parsed.success) {
    return apiError('validation_error', 'Invalid request parameters.', {
      status: 400,
      details: { issues: parsed.error.issues },
    });
  }

  const tenant = await resolveTenant(request, env);

  const { chemistry, nominalVoltage, estimatedCapacityKwh, requiredUnits, deliveryRegion } = parsed.data;

  // Derive per-unit Ah from total kWh
  const totalAh = (estimatedCapacityKwh * 1000) / nominalVoltage;
  const perUnitAh = totalAh / requiredUnits;

  // Match products
  const products = await matchBatteryProducts(env.DB, batteryVisibility(tenant), {
    chemistry,
    nominalVoltage,
    minCapacityAh: perUnitAh * 0.7,
    maxCapacityAh: perUnitAh * 1.3,
    requiredAh: perUnitAh,
    requiredUnits,
  });

  // Match vendors
  const vendorResult = await matchManufacturersForQuote(env.DB, {
    chemistry,
    systemVoltage: nominalVoltage,
    minCapacityAh: perUnitAh,
    deliveryRegion,
  });

  // EBATT-896 (BS_S3): a siteVendorOnly site names only its owner org's manufacturers.
  const siteVendors = await siteVendorScope(env.DB, tenant);
  const vendors = siteVendors === null
    ? vendorResult.matches
    : vendorResult.matches.filter((m) => siteVendors.includes(m.manufacturerId));

  return apiSuccess(
    {
      products,
      vendors: vendors.slice(0, 3),
    },
    { standard: 'EBATT-109-Sprint6' },
  );
}
