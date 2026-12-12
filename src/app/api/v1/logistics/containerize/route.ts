/**
 * POST /api/v1/logistics/containerize
 * Container packing calculation for battery shipments.
 * Auth-gated (session or API key). Rate-limited (20/min/user).
 *
 * Takes battery dimensions, weight, quantity, and optional container/pallet
 * preferences. Returns container type, pallet count, stacking levels,
 * and utilization metrics.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { containerizeInputSchema } from '@/lib/logistics/schemas';
import { calculateContainerLoad } from '@/lib/logistics/containerizer';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

const containerizeRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;

function checkContainerizeRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = containerizeRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    containerizeRateMap.set(userId, { count: 1, windowStart: now });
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

    if (!checkContainerizeRateLimit(auth.context.userId)) {
      return apiError('rate_limit_exceeded', 'Containerize rate limit: 20 per minute', {
        requestId,
      });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    const validation = containerizeInputSchema.safeParse(body);
    if (!validation.success) {
      return apiError('validation_error', 'Invalid containerization input', {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    const { chemistry, ...containerInput } = validation.data;
    const result = calculateContainerLoad(containerInput, chemistry);
    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(result, {
      standard: 'ISO 668',
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: 'logistics_containerize_error',
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
