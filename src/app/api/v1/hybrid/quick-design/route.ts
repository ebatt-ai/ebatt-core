/**
 * POST /api/v1/hybrid/quick-design — EBATT-944 Sprint 3
 *
 * Public, stateless CYC-1 sizing for the Quick Design wizard: one body in,
 * the three budget batteries (economy, balanced, premium) out. The arithmetic
 * is the shipped `sizeQuickDesignBatteries`; this route only validates the
 * wizard's five answers and maps the result envelope.
 *
 * No env, D1, auth or usage event: a local preview without D1 still serves it.
 * A module-private per-IP limiter (20/min) bounds repeated calls.
 */
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { apiSuccess, apiError } from '@/lib/api/response';
import { sizeQuickDesignBatteries } from '@/lib/hybrid-calculator/auto-sizer/cyc-battery';
import {
  RAPS_METHOD_VERSION,
  RAPS_STANDARD,
  RapsSizingInputError,
} from '@/lib/calculations/shared/raps-types';

export const dynamic = 'force-dynamic';

// ── Validation ─────────────────────────────────────────────────────────────

const cycleLifeSchema = z.object({
  cycles: z.number().positive(),
  rateC: z.number().positive(),
  temperatureC: z.number(),
  depthOfDischarge: z.number().gt(0).lte(1),
  endOfHealthFraction: z.number().gt(0).lte(1),
});

const cyclingSchema = z.object({
  maxDepthOfDischarge: z.number().gt(0).lte(1).optional(),
  dailyDepthOfDischargeLimit: z.number().gt(0).lte(1).optional(),
  ratedAh100h: z.number().positive().optional(),
  cycleLife: cycleLifeSchema.optional(),
  designLifeYears: z.number().positive().optional(),
});

const quickDesignSchema = z.object({
  applicationId: z.string().min(1).max(100),
  size: z.enum(['small', 'medium', 'large']),
  location: z.object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    country: z.string().length(2).optional(),
  }),
  // The autonomy values the wizard offers; anything else is a client bug.
  autonomyHours: z.union([
    z.literal(4),
    z.literal(8),
    z.literal(12),
    z.literal(18),
    z.literal(24),
  ]),
  budgetPreference: z.enum(['economy', 'balanced', 'premium']),
  // Ambient bound is deliberately wider than CYC-1's 55 °C ceiling: the engine
  // owns that refusal, not the schema.
  solarData: z
    .object({
      monthlyKtm: z.array(z.number().min(0).max(1)).length(12),
      ambientTemp: z.array(z.number().min(-60).max(70)).length(12),
    })
    .optional(),
  chemistry: z.enum(['lithium', 'vrla', 'vla']).optional(),
  cycling: cyclingSchema.optional(),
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

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  const ip =
    request.headers.get('cf-connecting-ip') ??
    request.headers.get('x-forwarded-for') ??
    'unknown';
  if (!checkRateLimit(ip)) {
    return apiError(
      'rate_limit_exceeded',
      'Too many requests. Please wait a moment.',
      { status: 429, requestId },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('validation_error', 'Invalid JSON in request body', {
      status: 400,
      requestId,
    });
  }

  const parsed = quickDesignSchema.safeParse(body);
  if (!parsed.success) {
    return apiError('validation_error', 'Input validation failed', {
      status: 400,
      requestId,
      details: {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
  }

  try {
    const batteries = sizeQuickDesignBatteries(parsed.data);
    return apiSuccess(
      { batteries },
      {
        standard: `${RAPS_METHOD_VERSION} (${RAPS_STANDARD})`,
        requestId,
      },
    );
  } catch (error) {
    if (
      error instanceof RapsSizingInputError ||
      (error instanceof Error &&
        error.message.startsWith('Unknown application preset: '))
    ) {
      return apiError('validation_error', error.message, {
        status: 400,
        requestId,
      });
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(
      JSON.stringify({ event: 'hybrid_quick_design_error', requestId, error: message }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
