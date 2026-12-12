/**
 * POST /api/v1/substation/design
 * Design a substation battery system with standard load profiles.
 * Auth-gated (session or API key). Rate-limited (20/min/user).
 *
 * Takes a voltage class, breaker count, and backup time. Returns standard
 * load profile, IEEE 485 sizing result, and substation-specific recommendations.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { substationDesignInputSchema } from '@/lib/substation/schemas';
import { designSubstationBattery } from '@/lib/substation/design-engine';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

const substationRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;

function checkSubstationRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = substationRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    substationRateMap.set(userId, { count: 1, windowStart: now });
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

    if (!checkSubstationRateLimit(auth.context.userId)) {
      return apiError('rate_limit_exceeded', 'Substation design rate limit: 20 per minute', {
        requestId,
      });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    const validation = substationDesignInputSchema.safeParse(body);
    if (!validation.success) {
      return apiError('validation_error', 'Invalid substation design input', {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    const result = designSubstationBattery(validation.data);
    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(result, {
      standard: 'IEEE 485',
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: 'substation_design_error',
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
