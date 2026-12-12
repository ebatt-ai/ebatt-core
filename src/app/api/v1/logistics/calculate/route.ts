/**
 * POST /api/v1/logistics/calculate
 * Full logistics calculation pipeline: hazmat + containerization + optional landed cost.
 * Auth-gated (session or API key). Rate-limited (20/min/user).
 *
 * Chains classifyHazmat → calculateContainerLoad → calculateLandedCost (conditional).
 * Landed cost is computed when both countries and exactly one valuation anchor are present:
 * cifValueUsd (plus baseFreightUsd) or a USD/quote-currency goods anchor. A goods anchor without
 * baseFreightUsd returns a partial breakdown whose freight-dependent lines are not estimated
 * (EBATT-814); a CIF anchor without freight returns no landed cost.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { logisticsCalculateInputSchema } from '@/lib/logistics/schemas';
import { calculateLogistics } from '@/lib/logistics/logistics-calculator';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

const calculateRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;

function checkCalculateRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = calculateRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    calculateRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }

  if (entry.count >= RATE_LIMIT_MAX) {
    return false;
  }

  entry.count++;
  return true;
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for('__cloudflare-context__')]
      ?.env as Env;
    if (!env?.DB) {
      return apiError('internal_error', 'Service temporarily unavailable', {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, {
        status: auth.status,
        requestId,
      });
    }

    if (!checkCalculateRateLimit(auth.context.userId)) {
      return apiError('rate_limit_exceeded', 'Logistics calculate rate limit: 20 per minute', {
        requestId,
      });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    const validation = logisticsCalculateInputSchema.safeParse(body);
    if (!validation.success) {
      return apiError('validation_error', 'Invalid logistics calculation input', {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    const result = calculateLogistics(validation.data);

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(result, {
      standard: 'IMDG/ADR/IATA DGR + ISO 668',
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: 'logistics_calculate_error',
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
