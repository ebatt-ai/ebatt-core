/**
 * POST /api/v1/logistics/classify
 * Hazmat classification for battery shipping.
 * Auth-gated (session or API key). Rate-limited (20/min/user).
 *
 * Takes battery chemistry and optional packing/watt-hour params.
 * Returns UN number, hazard class, packing group, labels, documents,
 * transport restrictions, and compliance advisories.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { hazmatClassifyInputSchema } from '@/lib/logistics/schemas';
import { classifyHazmat, getDocumentsForMode, getTransportRestriction } from '@/lib/logistics/hazmat-classifier';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

const classifyRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 20;

function checkClassifyRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = classifyRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    classifyRateMap.set(userId, { count: 1, windowStart: now });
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

    if (!checkClassifyRateLimit(auth.context.userId)) {
      return apiError('rate_limit_exceeded', 'Hazmat classify rate limit: 20 per minute', {
        requestId,
      });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    const validation = hazmatClassifyInputSchema.safeParse(body);
    if (!validation.success) {
      return apiError('validation_error', 'Invalid hazmat classification input', {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    const { chemistry, packingType, wattHours, transportMode } = validation.data;
    const result = classifyHazmat({ chemistry, packingType, wattHours });

    const enriched = transportMode
      ? {
          ...result,
          transportMode,
          modeDocuments: getDocumentsForMode(transportMode),
          modeRestriction: getTransportRestriction(result.hazardClass, transportMode),
        }
      : result;

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(enriched, {
      standard: 'IMDG/ADR/IATA DGR',
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: 'logistics_classify_error',
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
