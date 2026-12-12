/**
 * POST /api/v1/quick-design/events — Analytics event receiver
 *
 * Accepts anonymous Quick Design funnel events and stores in D1.
 * Rate-limited 60/min per IP. Auth-optional.
 * EBATT-109 Sprint 5 Phase 2.
 */

import { NextRequest } from 'next/server';
import { apiSuccess, apiError } from '@/lib/api/response';
import { getCloudflareEnv, isLocalDev, DEV_MODE_MESSAGE } from '@/lib/cloudflare-env';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

const VALID_EVENT_TYPES = ['step_enter', 'step_complete', 'flow_complete', 'flow_abandon', 'lead_capture_open', 'lead_capture_submit'];
const RATE_LIMIT_MAX = 60;
const RATE_LIMIT_WINDOW_MS = 60_000;

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now >= bucket.resetAt) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (bucket.count >= RATE_LIMIT_MAX) return false;
  bucket.count++;
  return true;
}

interface Env {
  DB: D1Database;
}

export async function POST(request: NextRequest): Promise<Response> {
  const env = getCloudflareEnv<Env>();
  if (!env?.DB) {
    return apiError('internal_error', isLocalDev() ? DEV_MODE_MESSAGE : 'Service temporarily unavailable', { status: 503 });
  }

  const ip = request.headers.get('cf-connecting-ip') ?? request.headers.get('x-forwarded-for') ?? 'unknown';
  if (!checkRateLimit(ip)) {
    return apiError('rate_limit_exceeded', 'Too many requests', { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('validation_error', 'Invalid JSON body', { status: 400 });
  }

  const { sessionId, eventType, step, applicationId, metadata } = body as Record<string, unknown>;

  if (typeof sessionId !== 'string' || sessionId.length < 1 || sessionId.length > 100) {
    return apiError('validation_error', 'Invalid sessionId', { status: 400 });
  }
  if (typeof eventType !== 'string' || !VALID_EVENT_TYPES.includes(eventType)) {
    return apiError('validation_error', 'Invalid eventType', { status: 400 });
  }

  try {
    await env.DB.prepare(
      'INSERT INTO quick_design_events (session_id, event_type, step, application_id, metadata) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(
        sessionId,
        eventType,
        typeof step === 'number' ? step : null,
        typeof applicationId === 'string' ? applicationId : null,
        typeof metadata === 'string' ? metadata : null,
      )
      .run();

    return apiSuccess({ recorded: true }, { standard: 'EBATT-109' });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return apiError('internal_error', `Failed to record event: ${msg}`, { status: 500 });
  }
}
